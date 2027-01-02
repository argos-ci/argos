import { getAddOnsMonthlyPrice, type AddOn } from "@argos/schemas/add-ons";
import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { getBilledMediaUploadsQuery } from "@/media/billed-uploads";
import { BILLABLE_TEST_MINUTES_SQL } from "@/test-report/billable-minutes";

import {
  Account,
  bucketBilledAt,
  clampedStorybookCount,
  COUNTED_INVOICE_STATUSES,
  Plan,
  StripeInvoice,
  Subscription,
  Team,
} from "../models";
import { getSubscriptionAddOns } from "./add-ons";
import { computeAdditionalScreenshots } from "./additional-screenshots";
import { computeAdditionalTestMinutes } from "./additional-test-minutes";

/** One billing period of an account, priced from the usage it accumulated. */
type BillingPeriodUsage = {
  from: Date;
  /** End of the period, or the moment it was read while still running. */
  to: Date;
  /**
   * When the period closes, whether or not it has.
   *
   * Distinct from `to`, which stops at the moment a running period was read.
   * This is the anniversary the next period opens on, and the day the included
   * quota resets. It cannot be derived outside this module: the boundary
   * follows the subscription, not the calendar.
   */
  endsAt: Date;
  /** False while the period is still accumulating usage. */
  closed: boolean;
  /**
   * Screenshots consumed over the period — Storybook ones included, and the
   * units standalone media uploads are billed as, which is what the overage
   * below is computed on. So it is above the sum of the period's buckets on a
   * project that records video.
   */
  screenshotsCount: number;
  /**
   * Cost of the screenshots consumed beyond the included quota over the
   * period, in the subscription's currency.
   */
  additionalScreenshotCost: number;
  /** Billable test minutes of the period, charged or not. */
  testMinutesCount: number;
  /** The overage of the period, screenshots and test minutes together. */
  additionalUsageCost: number;
  /**
   * What the overage comes to once the period closes if the account keeps the
   * pace it has held since the period opened. Null on a closed period, and on
   * one too young to read a pace off.
   */
  projectedAdditionalUsageCost: number | null;
  /**
   * The invoice Stripe raised when the period closed, which bills its overage
   * along with the plan and the add-ons. Null while the period runs, and when
   * the mirror holds no such invoice: it is still a draft (Stripe finalizes an
   * hour after the boundary), or the period closed on something other than a
   * renewal, such as a plan change.
   */
  invoice: StripeInvoice | null;
};

/**
 * Billing usage for one account, as needed to explain what it is about to pay.
 */
type AccountPeriodUsage = {
  /**
   * Periods Stripe actually invoices, most recent first: the one still
   * running, then the closed ones. Empty while the account is on its trial,
   * whose usage is never billed.
   */
  billingPeriods: BillingPeriodUsage[];
  /**
   * Screenshots consumed since the current period opened, billed or not.
   *
   * Kept apart from `billingPeriods` because it answers a different question.
   * That list is what Stripe invoices, so it is empty on a trial — but a trial
   * is precisely when what a team is consuming is worth watching, since it is
   * the thing that says whether it will convert.
   */
  currentPeriodScreenshotsCount: number;
};

/**
 * The Storybook mix of everything an account ever uploaded.
 *
 * Deliberately not part of `AccountBilling`: it is measured over the whole
 * history rather than over a window, so it cannot be bounded the way the
 * periods are, and it costs a scan of every bucket the account ever produced.
 * Read on its own so a caller that does not show it does not pay for it — the
 * team directory prices 150 accounts without ever asking for the mix.
 */
export type AccountStorybookTotals = {
  /**
   * Share of Storybook screenshots in everything the account ever uploaded,
   * between 0 and 1. Null when it never uploaded a screenshot at all — an
   * undefined mix, which is not the same as an all-neutral one.
   */
  ratio: number | null;
  /** Storybook screenshots uploaded since the account was created. */
  count: number;
};

/**
 * What an account is billed on, as needed to explain what it pays.
 *
 * The plan comes back even when there is nothing to price, because it is what
 * explains the absence: an account on a flat plan or on a granted one has no
 * overage of ours to quote, and saying which plan it is on is the difference
 * between an empty cell and an answer.
 */
export type AccountBilling = {
  /**
   * The forced plan when the account has been granted one, the active
   * subscription's plan otherwise, and null when it has neither. A personal
   * account's implicit free plan is not resolved here — this serves team
   * accounts.
   */
  plan: Plan | null;
  /**
   * What the plan costs per billing period on this account's subscription, in
   * that subscription's currency — the negotiated amount for a contract, the
   * published one otherwise. Null when Stripe has never been asked for it, or
   * has nothing to answer: see `Subscription.flatPrice`.
   */
  flatPrice: number | null;
  /**
   * The add-ons billed on top of the plan, read off what the team enabled. Empty
   * when the subscription cannot carry any: see `getSubscriptionAddOns`.
   */
  addOns: AddOn[];
  /**
   * Screenshots included in each billing period before the overage starts: the
   * amount the subscription states, and the plan's published one when it
   * states none — the same fallback `Account.getIncludedScreenshots` meters on.
   * Null only when there is no plan to fall back to, and for a granted plan,
   * which counts nothing against a quota.
   */
  includedScreenshots: number | null;
  /**
   * The same for the test minutes. Null on a plan that states none, and for a
   * granted one.
   */
  includedTestMinutes: number | null;
  /**
   * Usage-based billing. Null when the plan is not usage-based: there is no
   * overage to compute and no period to compute it over, which is a different
   * answer from one that consumed nothing.
   */
  periodUsage: AccountPeriodUsage | null;
};

/**
 * Billing periods read per account: the one still running, and the one before
 * it.
 *
 * One closed period is what pricing an account needs — it is the settled figure
 * the trial pipeline reads — and every extra period multiplies the rows the
 * aggregate below scans.
 */
const READ_PERIOD_COUNT = 2;

/**
 * Slack allowed when placing a period against the moment billing began.
 *
 * Converting a trial opens a new Stripe period at the instant the trial ends,
 * so the boundary between the two is one moment recorded twice: once as
 * `trialEndDate`, once as `current_period_start`. Stripe rounds both to the
 * second and Argos works out the start of a closed period from the running one,
 * so the two can land a few seconds apart. Compared strictly, that is enough to
 * read the first billed period as part of the trial. Periods are a month long,
 * so an hour of slack cannot swallow a real one.
 */
const PERIOD_BOUNDARY_TOLERANCE = 60 * 60 * 1000;

/** A window of one account's usage, as fed to the aggregate below. */
type AccountWindow = {
  accountId: string;
  index: number;
  from: Date;
  to: Date;
};

type AccountPeriod = AccountWindow & {
  /**
   * When the period closes, which the window above stops short of on the
   * running one — `to` is the moment it was read. Carried here rather than
   * recomputed later because it takes the subscription to derive.
   */
  endsAt: Date;
};

/**
 * How long a period has to have run before its pace says anything: over a few
 * hours, a single build would be multiplied into a month of them.
 */
const MIN_PROJECTION_ELAPSED = 24 * 60 * 60 * 1000;

/** Screenshots uploaded over one window, split by the way they are billed. */
export type ScreenshotTotals = {
  all: number;
  storybook: number;
};

/** What one account uploaded, per period. */
type AccountTotals = Map<number, ScreenshotTotals>;

const EMPTY_TOTALS: ScreenshotTotals = { all: 0, storybook: 0 };

/**
 * The quota a usage-based subscription is metered against. Stripe states it on
 * the subscription when its price carries the metadata, and nothing when it
 * does not, a GitHub subscription included: the plan's own quota applies then.
 */
export function getIncludedScreenshots(subscription: Subscription, plan: Plan) {
  return subscription.includedScreenshots ?? plan.includedScreenshots;
}

/** The same for the test minutes, which a plan may state no number of. */
export function getIncludedTestMinutes(subscription: Subscription, plan: Plan) {
  return subscription.includedTestMinutes ?? plan.includedTestMinutes;
}

/**
 * What the screenshots of one quota period cost beyond the quota. Storybook
 * screenshots fall back to the neutral price when they have none of their own,
 * exactly as the per-account cost does.
 */
export function getAdditionalScreenshotCost(input: {
  subscription: Subscription;
  totals: ScreenshotTotals;
  included: number;
}) {
  const { subscription, totals } = input;
  const additional = computeAdditionalScreenshots({
    neutral: totals.all - totals.storybook,
    storybook: totals.storybook,
    included: input.included,
  });
  const neutralPrice = subscription.additionalScreenshotPrice ?? 0;
  const storybookPrice =
    subscription.additionalStorybookScreenshotPrice ?? neutralPrice;
  return (
    additional.neutral * neutralPrice + additional.storybook * storybookPrice
  );
}

type PeriodUsage = { screenshots: ScreenshotTotals; testMinutes: number };

type IncludedUsage = { screenshots: number; testMinutes: number | null };

/** What the usage of one quota period costs beyond what the plan includes. */
function getAdditionalUsageCost(input: {
  subscription: Subscription;
  usage: PeriodUsage;
  included: IncludedUsage;
}): { screenshots: number; total: number } {
  const { subscription, usage, included } = input;
  const screenshots = getAdditionalScreenshotCost({
    subscription,
    totals: usage.screenshots,
    included: included.screenshots,
  });
  const testMinutes = computeAdditionalTestMinutes({
    minutes: usage.testMinutes,
    included: included.testMinutes,
    price: subscription.additionalTestMinutePrice,
  }).cost;
  return { screenshots, total: screenshots + testMinutes };
}

/**
 * What the overage of a running period comes to at its close, at the pace held
 * so far. Null when the period is too young to read a pace off.
 *
 * The usage is projected and then priced, rather than the cost scaled up: what
 * the plan includes is spent once, so the overage grows faster than the usage
 * does.
 */
export function getProjectedAdditionalUsageCost(input: {
  subscription: Subscription;
  usage: PeriodUsage;
  included: IncludedUsage;
  period: { from: Date; to: Date; endsAt: Date };
  /** Overage past which the account's builds are paused, if any. */
  blockingSpendLimit: number | null;
}): number | null {
  const { subscription, usage, included, period, blockingSpendLimit } = input;
  const elapsed = period.to.getTime() - period.from.getTime();

  if (elapsed < MIN_PROJECTION_ELAPSED) {
    return null;
  }

  const duration = period.endsAt.getTime() - period.from.getTime();
  // Never under 1: a period read moments past its end has not rolled over yet.
  const ratio = Math.max(1, duration / elapsed);
  const { total: projectedCost } = getAdditionalUsageCost({
    subscription,
    usage: {
      screenshots: {
        all: Math.round(usage.screenshots.all * ratio),
        storybook: Math.round(usage.screenshots.storybook * ratio),
      },
      testMinutes: Math.round(usage.testMinutes * ratio),
    },
    included,
  });

  if (blockingSpendLimit === null) {
    return projectedCost;
  }

  // Usage stops at the limit, but what is already over it stays due.
  const { total: currentCost } = getAdditionalUsageCost({
    subscription,
    usage,
    included,
  });
  return Math.max(currentCost, Math.min(projectedCost, blockingSpendLimit));
}

/** The billing period still running, or undefined while none is billed. */
export function getRunningPeriod(billing: AccountBilling) {
  return billing.periodUsage?.billingPeriods.find((period) => !period.closed);
}

/**
 * What a period comes to before Stripe invoices it: the plan, the add-ons and
 * the overage. The flat price is the caller's, since each one settles a
 * missing amount its own way.
 */
export function getEstimatedPeriodAmount(input: {
  flatPrice: number;
  addOns: AddOn[];
  period: Pick<BillingPeriodUsage, "additionalUsageCost">;
}): number {
  return (
    input.flatPrice +
    getAddOnsMonthlyPrice(input.addOns) +
    input.period.additionalUsageCost
  );
}

const CLAMPED_STORYBOOK_COUNT = clampedStorybookCount("sb");
const BUCKET_BILLED_AT = bucketBilledAt("sb");

/** Rows of `(accountId, index, from, to)` to join the usage tables against. */
function buildPeriodValues(periods: AccountWindow[]) {
  return {
    sql: periods
      .map(() => `(?::bigint, ?::int, ?::timestamptz, ?::timestamptz)`)
      .join(", "),
    bindings: periods.flatMap((period) => [
      period.accountId,
      period.index,
      period.from.toISOString(),
      period.to.toISOString(),
    ]),
  };
}

/**
 * Sum screenshots per account and per period in a single pass.
 *
 * Every account has its own period boundaries — they follow the subscription's
 * anniversary, not the calendar — so the windows travel with the rows as a
 * `VALUES` list that bounds the join, and each period's totals come out of one
 * group. The alternative is one query per account and per period, which is what
 * this exists to avoid.
 *
 * The joins are left joins throughout: an account whose projects never produced
 * a bucket still has to come back with zeros rather than vanish from the batch.
 */
export async function getScreenshotTotals(
  periods: AccountWindow[],
): Promise<Map<string, AccountTotals>> {
  // `accounts.id` is a bigint and the bindings arrive as strings, so the values
  // are cast explicitly — Postgres cannot infer the type of a bare parameter in
  // a `VALUES` list, and would refuse to join it against `projects."accountId"`.
  const values = buildPeriodValues(periods);

  const bucketTotals = knex
    .select("v.accountId", "v.index")
    .select(
      // `screenshotCount` is null until a bucket completes, and the billing
      // aggregate it mirrors sums it as-is rather than filtering incomplete
      // buckets out. Coalescing here keeps both sides on the same number.
      knex.raw(`coalesce(sum(sb."screenshotCount"), 0) as "periodAll"`),
      // A bucket's Storybook count is clamped to its total before being summed.
      // The two used to be counted by two separate queries, so buckets written
      // back then can hold more Storybook screenshots than screenshots, which
      // would make the neutral count negative. Mirrors
      // `Account.$getScreenshotCountBetween`.
      knex.raw(
        `coalesce(sum(${CLAMPED_STORYBOOK_COUNT}), 0) as "periodStorybook"`,
      ),
    )
    .from(
      knex.raw(
        `(values ${values.sql}) as v("accountId", "index", "from", "to")`,
        values.bindings,
      ),
    )
    .leftJoin("projects as p", "p.accountId", "v.accountId")
    // Each row carries its own boundaries, so this reads `v."from"` and
    // `v."to"` rather than one minimum for the whole batch: a single yearly
    // subscription would otherwise push that minimum two years back and unbound
    // everyone else. The pair is what `screenshot_buckets_projectid_billedat_index`
    // indexes, so it reads as one range.
    .leftJoin("screenshot_buckets as sb", (join) => {
      join
        .on("sb.projectId", "p.id")
        .andOn(knex.raw(`${BUCKET_BILLED_AT} >= v."from"`))
        .andOn(knex.raw(`${BUCKET_BILLED_AT} < v."to"`));
    })
    .groupBy("v.accountId", "v.index") as unknown as Promise<
    {
      accountId: string | number;
      index: string | number;
      periodAll: string | number;
      periodStorybook: string | number;
    }[]
  >;

  // Media hangs off a project, like a bucket does, but it still cannot ride the
  // join above: joining two independent one-to-many tables in a single pass
  // multiplies their rows against each other. It is aggregated separately and
  // added in.
  //
  // Sent together rather than one after the other: neither reads the other's
  // result, so awaiting them in turn spent the two scans end to end for no
  // reason. On a directory page this is the whole of the billing wait.
  const [rows, mediaUnits] = await Promise.all([
    bucketTotals,
    getMediaUnits(periods),
  ]);

  const totalsByAccountId = new Map<string, AccountTotals>();
  for (const row of rows) {
    const accountId = String(row.accountId);
    const index = Number(row.index);
    const media = mediaUnits.get(accountId);
    const totals =
      totalsByAccountId.get(accountId) ?? new Map<number, ScreenshotTotals>();
    totals.set(index, {
      // Media is never Storybook, so it lifts the total without touching the
      // Storybook count — the neutral half absorbs it.
      all: (Number(row.periodAll) || 0) + (media?.get(index) ?? 0),
      storybook: Number(row.periodStorybook) || 0,
    });
    totalsByAccountId.set(accountId, totals);
  }

  return totalsByAccountId;
}

/**
 * Screenshot units charged by standalone media uploads, per account and per
 * period, over the same windows as the bucket totals.
 */
async function getMediaUnits(
  periods: AccountWindow[],
): Promise<Map<string, Map<number, number>>> {
  const values = buildPeriodValues(periods);

  const rows = (await knex
    .select("v.accountId", "v.index")
    .select(
      knex.raw(
        `coalesce(sum(mv."billedUnits") filter (where mv."uploadedAt" >= v."from" and mv."uploadedAt" < v."to"), 0) as "period"`,
      ),
    )
    .from(
      knex.raw(
        `(values ${values.sql}) as v("accountId", "index", "from", "to")`,
        values.bindings,
      ),
    )
    // Media reaches the account through its project, exactly as a bucket does —
    // which is what makes a project transfer carry its billing with it.
    .leftJoin("projects as p", "p.accountId", "v.accountId")
    // Bounded by the upload date, not the media's: a version can be uploaded
    // long after the media row it hangs off was created, which is what
    // replacing a recording is.
    .leftJoin(
      getBilledMediaUploadsQuery(
        knex("projects")
          .select("id")
          .whereIn(
            "accountId",
            periods.map((period) => period.accountId),
          ),
      ).as("mv"),
      (join) => {
        join
          .on("mv.projectId", "p.id")
          .andOn(knex.raw(`mv."uploadedAt" >= v."from"`))
          .andOn(knex.raw(`mv."uploadedAt" < v."to"`));
      },
    )
    .groupBy("v.accountId", "v.index")) as unknown as {
    accountId: string | number;
    index: string | number;
    period: string | number;
  }[];

  const unitsByAccountId = new Map<string, Map<number, number>>();
  for (const row of rows) {
    const accountId = String(row.accountId);
    const units = unitsByAccountId.get(accountId) ?? new Map<number, number>();
    units.set(Number(row.index), Number(row.period) || 0);
    unitsByAccountId.set(accountId, units);
  }

  return unitsByAccountId;
}

/**
 * Billable test minutes per account and per period, over the same windows. An
 * account without any has no entry.
 */
async function getTestMinutes(
  periods: AccountWindow[],
): Promise<Map<string, Map<number, number>>> {
  const values = buildPeriodValues(periods);
  const rows = await knex
    .from(
      knex.raw(
        `(values ${values.sql}) as v("accountId", "index", "from", "to")`,
        values.bindings,
      ),
    )
    .join("projects as p", "p.accountId", "v.accountId")
    .join("billable_test_run_usage as usage", (join) => {
      join
        .on("usage.projectId", "p.id")
        .andOn(knex.raw(`usage."ranAt" >= v."from"`))
        .andOn(knex.raw(`usage."ranAt" < v."to"`));
    })
    .groupBy("v.accountId", "v.index")
    .select<{ accountId: string; index: number; minutes: number }[]>(
      "v.accountId",
      "v.index",
      knex.raw(`${BILLABLE_TEST_MINUTES_SQL} as minutes`),
    );

  const minutesByAccountId = new Map<string, Map<number, number>>();
  for (const row of rows) {
    const minutes =
      minutesByAccountId.get(row.accountId) ?? new Map<number, number>();
    minutes.set(row.index, row.minutes);
    minutesByAccountId.set(row.accountId, minutes);
  }
  return minutesByAccountId;
}

/**
 * Screenshots billed to each project of an account over one window, counted as
 * `getScreenshotTotals` counts the account's: from its buckets, and from the
 * units of its media uploads. A project that uploaded nothing is left out.
 */
export async function getProjectScreenshotCounts(input: {
  accountId: string;
  from: Date;
  to: Date;
}): Promise<{ projectId: string; name: string; count: number }[]> {
  const from = input.from.toISOString();
  const to = input.to.toISOString();
  const projectIds = knex("projects")
    .select("id")
    .where({ accountId: input.accountId });
  const usage = knex
    .select("sb.projectId", "sb.screenshotCount as units")
    .from("screenshot_buckets as sb")
    .whereIn("sb.projectId", projectIds)
    .whereRaw(`${BUCKET_BILLED_AT} >= ?`, [from])
    .whereRaw(`${BUCKET_BILLED_AT} < ?`, [to])
    .unionAll(
      knex
        .select("mv.projectId", "mv.billedUnits")
        .from(getBilledMediaUploadsQuery(projectIds).as("mv"))
        .where("mv.uploadedAt", ">=", from)
        .where("mv.uploadedAt", "<", to),
    );
  const rows = (await knex
    .select("p.id", "p.name")
    .sum("u.units as count")
    .from(usage.as("u"))
    .join("projects as p", "p.id", "u.projectId")
    .groupBy("p.id", "p.name")) as unknown as {
    id: string;
    name: string;
    count: string | null;
  }[];
  return rows.map((row) => ({
    projectId: row.id,
    name: row.name,
    count: Number(row.count),
  }));
}

/**
 * The Storybook mix of a batch of accounts, over everything they ever uploaded.
 *
 * Unbounded by nature — the mix is a property of the whole history — so this
 * reads every bucket and every media version the accounts ever produced. That is
 * expensive on exactly the accounts that matter, which is why it is its own
 * function behind its own loader rather than a column of the period aggregate:
 * a caller that does not show the mix never runs it.
 */
export async function getAccountStorybookTotals(
  accountIds: string[],
): Promise<Map<string, AccountStorybookTotals>> {
  const result = new Map<string, AccountStorybookTotals>();

  if (accountIds.length === 0) {
    return result;
  }

  const [bucketRows, mediaRows] = await Promise.all([
    knex
      .select("p.accountId")
      .select(
        knex.raw(`coalesce(sum(sb."screenshotCount"), 0) as "all"`),
        knex.raw(`coalesce(sum(${CLAMPED_STORYBOOK_COUNT}), 0) as "storybook"`),
      )
      .from("projects as p")
      .leftJoin("screenshot_buckets as sb", "sb.projectId", "p.id")
      .whereIn("p.accountId", accountIds)
      .groupBy("p.accountId") as unknown as Promise<
      {
        accountId: string | number;
        all: string | number;
        storybook: string | number;
      }[]
    >,
    knex
      .select("p.accountId")
      .select(knex.raw(`coalesce(sum(mv."billedUnits"), 0) as "all"`))
      .from("projects as p")
      .leftJoin(
        getBilledMediaUploadsQuery(
          knex("projects").select("id").whereIn("accountId", accountIds),
        ).as("mv"),
        "mv.projectId",
        "p.id",
      )
      .whereIn("p.accountId", accountIds)
      .groupBy("p.accountId") as unknown as Promise<
      { accountId: string | number; all: string | number }[]
    >,
  ]);

  // Media is never Storybook, so it lifts the denominator without touching the
  // numerator — the neutral half absorbs it.
  const mediaByAccountId = new Map(
    mediaRows.map((row) => [String(row.accountId), Number(row.all) || 0]),
  );

  for (const accountId of accountIds) {
    result.set(accountId, { ratio: null, count: 0 });
  }

  for (const row of bucketRows) {
    const accountId = String(row.accountId);
    const storybook = Number(row.storybook) || 0;
    const all = (Number(row.all) || 0) + (mediaByAccountId.get(accountId) ?? 0);
    result.set(accountId, {
      ratio: all > 0 ? storybook / all : null,
      count: storybook,
    });
  }

  return result;
}

/** A closed period, with what it takes to find the invoice it closed on. */
type ClosingPeriod = {
  period: AccountPeriod;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  /** When the period after it ends, which bounds the search. */
  nextEndsAt: Date;
};

/**
 * The invoice each closed period closed on, in one query whatever the batch
 * size.
 *
 * A renewal raises one `subscription_cycle` invoice at the boundary, billing
 * the overage of the period that ends there with the plan and the add-ons. So
 * a period's invoice is the cycle invoice raised between its end and the end
 * of the period after it. Filtered on the customer as well as on the
 * subscription because the customer is what the mirror indexes.
 */
async function getClosingInvoices(
  closingPeriods: ClosingPeriod[],
): Promise<Map<AccountPeriod, StripeInvoice>> {
  const result = new Map<AccountPeriod, StripeInvoice>();

  if (closingPeriods.length === 0) {
    return result;
  }

  const earliestEnd = Math.min(
    ...closingPeriods.map(({ period }) => period.endsAt.getTime()),
  );
  const invoices = await StripeInvoice.query()
    .whereIn("stripeCustomerId", [
      ...new Set(closingPeriods.map((item) => item.stripeCustomerId)),
    ])
    .whereIn("stripeSubscriptionId", [
      ...new Set(closingPeriods.map((item) => item.stripeSubscriptionId)),
    ])
    .where("billingReason", "subscription_cycle")
    .whereIn("status", COUNTED_INVOICE_STATUSES)
    .where(
      "stripeCreatedAt",
      ">=",
      new Date(earliestEnd - PERIOD_BOUNDARY_TOLERANCE).toISOString(),
    )
    .orderBy("stripeCreatedAt", "asc");
  const invoicesBySubscriptionId = Map.groupBy(
    invoices,
    (invoice) => invoice.stripeSubscriptionId,
  );

  for (const { period, stripeSubscriptionId, nextEndsAt } of closingPeriods) {
    const from = period.endsAt.getTime() - PERIOD_BOUNDARY_TOLERANCE;
    const until = nextEndsAt.getTime() - PERIOD_BOUNDARY_TOLERANCE;
    const invoice = invoicesBySubscriptionId
      .get(stripeSubscriptionId)
      ?.find((candidate) => {
        const createdAt = new Date(candidate.stripeCreatedAt).getTime();
        return createdAt >= from && createdAt < until;
      });
    if (invoice) {
      result.set(period, invoice);
    }
  }

  return result;
}

/**
 * Whether a period is one Stripe invoices. `index` counts periods back from
 * the running one, 0.
 */
export function checkIsBilledPeriod(
  period: { from: Date; index: number },
  subscription: Subscription,
): boolean {
  const from = period.from.getTime();

  // Stripe never bills usage consumed during a trial, and converting one opens
  // a fresh period at the instant it ends — so no period straddles that
  // boundary, and every period before it is trial usage.
  if (subscription.trialEndDate) {
    const trialEnd = new Date(subscription.trialEndDate).getTime();
    if (from < trialEnd - PERIOD_BOUNDARY_TOLERANCE) {
      return false;
    }
  }

  // The period still running is real whatever the rest says: it is the one
  // usage is accruing into right now.
  if (period.index === 0) {
    return true;
  }

  // Boundaries are walked back from an anniversary, so they keep going past the
  // point where the subscription itself begins. A closed period from before it
  // existed is an invoice that was never sent.
  const createdAt = new Date(subscription.createdAt).getTime();
  return from >= createdAt - PERIOD_BOUNDARY_TOLERANCE;
}

/**
 * What a batch of accounts is billed on, in a handful of queries whatever the
 * batch size.
 *
 * Every requested account gets an entry, so a caller never has to tell a missing
 * answer from an empty one.
 */
export async function getAccountBillings(
  accounts: Account[],
): Promise<Map<string, AccountBilling>> {
  const result = new Map<string, AccountBilling>();

  if (accounts.length === 0) {
    return result;
  }

  // A forced plan overrides whatever subscription rows the account may still
  // carry — the subscription manager reports no active subscription at all for
  // it. These are the granted plans, open source above all: they read as
  // `active` everywhere while billing nothing, so a leftover subscription must
  // not earn them a price here. The plan itself is still reported: it is what
  // explains why the account is billed nothing.
  const subscribedAccounts: Account[] = [];
  const forcedPlanIds = new Set<string>();
  for (const account of accounts) {
    if (account.forcedPlanId === null) {
      subscribedAccounts.push(account);
    } else {
      forcedPlanIds.add(account.forcedPlanId);
    }
  }

  if (forcedPlanIds.size > 0) {
    const forcedPlans = await Plan.query().findByIds([...forcedPlanIds]);
    const forcedPlanById = new Map(forcedPlans.map((plan) => [plan.id, plan]));
    for (const account of accounts) {
      if (account.forcedPlanId !== null) {
        const plan = forcedPlanById.get(account.forcedPlanId) ?? null;
        result.set(account.id, {
          plan,
          // A forced plan is not paid for, so there is no amount to report
          // even when a leftover subscription still carries one.
          flatPrice: null,
          addOns: [],
          // Only a flat plan rejects the builds past its quota: a usage-based
          // one bills them, which a forced plan never does.
          includedScreenshots:
            plan && !plan.usageBased ? plan.includedScreenshots : null,
          includedTestMinutes: null,
          periodUsage: null,
        });
      }
    }
  }

  if (subscribedAccounts.length === 0) {
    return result;
  }

  const teamIds = subscribedAccounts.flatMap((account) =>
    account.teamId ? [account.teamId] : [],
  );

  // Deliberately not filtered on `plan.usageBased`: this has to pick the same
  // subscription as `Account.getActiveSubscription()`, which selects on
  // `includedScreenshots` alone. Narrowing to usage-based plans before the
  // `DISTINCT ON` would let an account holding both a flat and a usage-based
  // active subscription resolve one subscription here and the other there —
  // pricing the row against a plan it is not billed on. The plan is checked
  // below instead, once the same winner has been picked.
  const [subscriptions, teams] = await Promise.all([
    Subscription.query()
      .select("subscriptions.*")
      .withGraphFetched("plan")
      .joinRelated("plan")
      .whereIn(
        "subscriptions.accountId",
        subscribedAccounts.map((account) => account.id),
      )
      .whereRaw("?? < now()", "subscriptions.startDate")
      .whereIn("subscriptions.status", ["active", "trialing", "past_due"])
      .where((query) =>
        query
          .whereNull("subscriptions.endDate")
          .orWhereRaw("?? >= now()", "subscriptions.endDate"),
      )
      .distinctOn("subscriptions.accountId")
      .orderBy("subscriptions.accountId")
      .orderBy("plan.includedScreenshots", "DESC"),
    teamIds.length > 0 ? Team.query().findByIds(teamIds) : [],
  ]);

  const subscriptionByAccountId = new Map(
    subscriptions.map((subscription) => [subscription.accountId, subscription]),
  );
  const accountById = new Map(
    subscribedAccounts.map((account) => [account.id, account]),
  );
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const teamByAccountId = new Map(
    subscribedAccounts.map((account) => [
      account.id,
      account.teamId ? teamById.get(account.teamId) : undefined,
    ]),
  );

  const now = new Date();
  const periodsByAccountId = new Map<string, AccountPeriod[]>();
  const closingPeriods: ClosingPeriod[] = [];

  for (const account of subscribedAccounts) {
    const subscription = subscriptionByAccountId.get(account.id);
    if (!subscription?.plan?.usageBased) {
      result.set(account.id, {
        plan: subscription?.plan ?? null,
        flatPrice: subscription?.flatPrice ?? null,
        addOns: subscription
          ? getSubscriptionAddOns(teamByAccountId.get(account.id), subscription)
          : [],
        includedScreenshots:
          subscription?.includedScreenshots ??
          subscription?.plan?.includedScreenshots ??
          null,
        includedTestMinutes: subscription?.plan
          ? getIncludedTestMinutes(subscription, subscription.plan)
          : null,
        periodUsage: null,
      });
      continue;
    }
    // Contiguous windows, newest first: each period runs until the next one
    // opens, and the one still running until now.
    const starts = subscription.getPeriodStarts(
      now,
      subscription.plan.interval,
      READ_PERIOD_COUNT,
    );
    const runningPeriodEnd = subscription.getPeriodEnd(
      now,
      subscription.plan.interval,
    );
    const accountPeriods = starts.map((from, index) => ({
      accountId: account.id,
      index,
      from,
      to: starts[index - 1] ?? now,
      // A closed period ends exactly where the next one opens. The running
      // one has no next period yet, so its end comes off the subscription.
      endsAt: starts[index - 1] ?? runningPeriodEnd,
    }));
    periodsByAccountId.set(account.id, accountPeriods);

    const { stripeSubscriptionId } = subscription;
    const { stripeCustomerId } = account;
    if (stripeSubscriptionId && stripeCustomerId) {
      for (const period of accountPeriods) {
        const next = accountPeriods[period.index - 1];
        if (next && checkIsBilledPeriod(period, subscription)) {
          closingPeriods.push({
            period,
            stripeCustomerId,
            stripeSubscriptionId,
            nextEndsAt: next.endsAt,
          });
        }
      }
    }
  }

  const periods = [...periodsByAccountId.values()].flat();

  if (periods.length === 0) {
    return result;
  }

  const [totalsByAccountId, testMinutesByAccountId, invoiceByPeriod] =
    await Promise.all([
      getScreenshotTotals(periods),
      getTestMinutes(periods),
      getClosingInvoices(closingPeriods),
    ]);

  for (const [accountId, accountPeriods] of periodsByAccountId) {
    const subscription = subscriptionByAccountId.get(accountId);
    const plan = subscription?.plan;
    const totals = totalsByAccountId.get(accountId);
    const account = accountById.get(accountId);
    invariant(
      subscription && plan && totals && account,
      "every account with periods has a usage-based subscription and totals",
    );

    const included: IncludedUsage = {
      screenshots: getIncludedScreenshots(subscription, plan),
      testMinutes: getIncludedTestMinutes(subscription, plan),
    };
    const testMinutes = testMinutesByAccountId.get(accountId);

    // The period holding now, whether or not Stripe bills it.
    const runningTotals = totals.get(0) ?? EMPTY_TOTALS;

    result.set(accountId, {
      plan,
      flatPrice: subscription.flatPrice,
      addOns: getSubscriptionAddOns(
        teamByAccountId.get(accountId),
        subscription,
      ),
      includedScreenshots: included.screenshots,
      includedTestMinutes: included.testMinutes,
      periodUsage: {
        currentPeriodScreenshotsCount: runningTotals.all,
        billingPeriods: accountPeriods
          .filter((period) => checkIsBilledPeriod(period, subscription))
          .map((period) => {
            const usage: PeriodUsage = {
              screenshots: totals.get(period.index) ?? EMPTY_TOTALS,
              testMinutes: testMinutes?.get(period.index) ?? 0,
            };
            // What the plan includes resets at every period, so the overage is
            // computed period by period rather than off a running total.
            const cost = getAdditionalUsageCost({
              subscription,
              usage,
              included,
            });
            return {
              from: period.from,
              to: period.to,
              endsAt: period.endsAt,
              closed: period.index > 0,
              screenshotsCount: usage.screenshots.all,
              additionalScreenshotCost: cost.screenshots,
              testMinutesCount: usage.testMinutes,
              additionalUsageCost: cost.total,
              projectedAdditionalUsageCost:
                period.index === 0
                  ? getProjectedAdditionalUsageCost({
                      subscription,
                      usage,
                      included,
                      period,
                      blockingSpendLimit: account.blockWhenSpendLimitIsReached
                        ? account.meteredSpendLimitByPeriod
                        : null,
                    })
                  : null,
              invoice: invoiceByPeriod.get(period) ?? null,
            };
          }),
      },
    });
  }

  return result;
}
