import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import {
  Account,
  bucketBilledAt,
  StripeInvoice,
  StripeInvoiceSync,
  Subscription,
} from "@/database/models";
import { computeAdditionalTestMinutes } from "@/database/services/additional-test-minutes";
import {
  getAccountBillings,
  getEstimatedPeriodAmount,
} from "@/database/services/period-usage";
import { getBilledMediaUploadsQuery } from "@/media/billed-uploads";
import { getBillableTestMinutesByAccountId } from "@/test-report/billable-minutes";
import { startOfUTCMonth } from "@/util/utc-month";

import {
  getCoveredMonths,
  readRevenueEntries,
  type RevenueEntry,
  type RevenueInvoice,
} from "./revenue-lines";

/** What the teams on one billing interval contributed to a month. */
type StaffRevenueSplit = {
  revenue: number;
  teamsCount: number;
  /**
   * The part of `revenue` invoiced in a currency other than euros, converted
   * at the rate Stripe settled it at.
   *
   * Stripe states each invoice in the currency it was raised in, so this says
   * how much of the figure rests on a conversion.
   */
  foreignRevenue: number;
  /**
   * The part of `foreignRevenue` converted at `EUR_PER_USD` instead, because
   * no payment Stripe settled tells the rate.
   */
  fixedRateRevenue: number;
};

/** One invoice behind a team's month line. */
type StaffRevenueMonthTeamInvoice = {
  /** Net of tax and credit notes, in the currency it was raised in. */
  amount: number;
  currency: string;
  /** When it was raised. */
  invoicedAt: Date;
};

/** An amount in the currency it is stated in. */
type StaffRevenuePrice = {
  amount: number;
  currency: string;
};

/** What one team was invoiced over a month, one line of the breakdown. */
type StaffRevenueMonthTeam = {
  /** The team's slug, which names its pages. */
  slug: string;
  /** The team's display name, when it has one. */
  name: string | null;
  /** The Stripe customer the invoices were raised on. */
  stripeCustomerId: string;
  /** What the invoices add up to, in `currency`. */
  amount: number;
  /** The currency the team is invoiced in — null when a month mixes several. */
  currency: string | null;
  /** In euros, like the split it sums into. */
  revenue: number;
  /**
   * Screenshots the team consumed over the month — and, on a line still to be
   * billed, over the period its estimate was computed on.
   *
   * Beside the bill rather than behind it: a cycle bills the period it just
   * closed, which straddles two calendar months, so this is what the team got
   * through in the month the line is filed under, not what that invoice was
   * raised on.
   */
  screenshotsCount: number;
  /** Billable test minutes, over the same days and with the same caveat. */
  testMinutesCount: number;
  /**
   * What the plan itself costs over a period, before any usage — null when the
   * subscription carries no amount, or when the team is no longer billed.
   *
   * This and the two below describe the subscription **as it stands today**,
   * not as it stood in the month: they are read to decide what to offer a team
   * next, which is a question about the present. Every other figure on the line
   * is read off the invoice and cannot be rewritten by a plan change.
   */
  planPrice: StaffRevenuePrice | null;
  /** What a period includes before overage is billed, on that same plan. */
  includedScreenshots: number | null;
  /** That plan's name, which says whether its quota is worth printing. */
  planName: string | null;
  /** The invoices the line adds up, newest first. Empty on an estimate. */
  invoices: StaffRevenueMonthTeamInvoice[];
  /**
   * When the cycle is expected to raise the bill, on a line Stripe has not
   * billed yet — and null on every line read from a real invoice.
   *
   * Such a line is an estimate, so it stays out of the month's own figures:
   * they report what was invoiced, and a projection summed into them would be
   * indistinguishable from money that came in.
   */
  estimatedAt: Date | null;
};

/** What Argos billed over one calendar month. */
type StaffRevenueMonth = {
  /** The first instant of the month, in UTC — what names it on screen. */
  month: Date;
  /** The splits below, added up. */
  revenue: number;
  /** What teams billed by the month were invoiced that month. */
  monthlyPlans: StaffRevenueSplit;
  /**
   * What the annual contracts contributed to the month: their invoices
   * amortized, day by day, over the stretch each one pays for.
   */
  yearlyPlans: StaffRevenueSplit;
  /**
   * What the annual contracts were invoiced that month for the usage their
   * year ran past its quota, billed at the renewal.
   */
  annualOverage: StaffRevenueSplit;
  /**
   * What GitHub Marketplace brought in over the month — beside the two above
   * rather than inside them, since GitHub bills it and Argos never sees it.
   */
  githubPlans: StaffRevenueSplit;
};

/** Upper bound on the window one call will read. */
export const MAX_MONTHS = 24;

/** The currency every amount on this page is stated in. */
const REPORTING_CURRENCY = "eur";

/**
 * Euros per dollar, where no rate Stripe settled can be read.
 *
 * The revenue page converts each invoice at the rate Stripe settled its
 * payments at, or at the nearest one it settled when the invoice was paid
 * out of band or not yet; this is the last resort, and the page names what
 * it converted at it. The other staff pages convert at it throughout.
 * ECB said 0.855 on 2026-08-21; update it when the market drifts too far.
 */
const EUR_PER_USD = 0.855;

/**
 * The statuses an invoice counts as revenue under: raised, whether it was
 * paid, is still due, or was written off. Revenue is what was sold; a bill
 * that never cleared is a collection question.
 */
const REVENUE_INVOICE_STATUSES = ["paid", "open", "uncollectible"];

/** A Marketplace subscription, and the stretch it was billed over. */
type MarketplaceSubscription = {
  accountId: string;
  priceCents: number;
  startDate: string;
  endDate: string | null;
  trialEndDate: string | null;
};

/**
 * Every team subscription GitHub bills, with the dates that say which months
 * it was billed over.
 *
 * Read by dates rather than by today's status: what a past month brought in
 * is what was subscribed *then*, and a subscription cancelled since still
 * earned the months it ran for. The same book the Stripe figures read —
 * teams, none of them granted a plan rather than billed.
 */
async function getMarketplaceSubscriptions(): Promise<
  MarketplaceSubscription[]
> {
  const rows = (await Subscription.query()
    .select(
      "subscriptions.accountId",
      "subscriptions.startDate",
      "subscriptions.endDate",
      "subscriptions.trialEndDate",
      "plan.githubMonthlyPriceCents",
    )
    .joinRelated("plan")
    .join("accounts", "accounts.id", "subscriptions.accountId")
    .whereNotNull("accounts.teamId")
    .whereNull("accounts.userId")
    .whereNull("accounts.forcedPlanId")
    .where("subscriptions.provider", "github")
    .whereNotNull("plan.githubMonthlyPriceCents")) as unknown as {
    accountId: string | number;
    startDate: string;
    endDate: string | null;
    trialEndDate: string | null;
    githubMonthlyPriceCents: number;
  }[];

  return rows.map((row) => ({
    accountId: String(row.accountId),
    priceCents: row.githubMonthlyPriceCents,
    startDate: row.startDate,
    endDate: row.endDate,
    trialEndDate: row.trialEndDate,
  }));
}

/**
 * What GitHub Marketplace brought in over one month, in euros, gross of the
 * 5% GitHub keeps.
 *
 * The subscriptions running that month at their plans' list prices — GitHub
 * exposes no seller invoice API, only its listing and its subscribers, so
 * there are no invoices of its to mirror the way Stripe's are. Priced at
 * today's list, which is the one thing here that has no history: a plan's
 * price changing would restate the months before it, where the subscribers
 * that came and went are read from their own dates.
 */
function getMarketplaceMonthRevenue(
  subscriptions: MarketplaceSubscription[],
  month: { start: number; end: number },
  elapsed: { start: number; end: number },
  rates: EurRates,
): StaffRevenueSplit {
  const split = createSplit();
  const byAccount = new Map<string, number>();
  const monthMs = month.end - month.start;

  for (const subscription of subscriptions) {
    const started = new Date(subscription.startDate).getTime();
    const ended = subscription.endDate
      ? new Date(subscription.endDate).getTime()
      : Number.POSITIVE_INFINITY;
    // A trial bills nothing, so a month it was still running through earned
    // nothing either.
    const trialEnded = subscription.trialEndDate
      ? new Date(subscription.trialEndDate).getTime()
      : Number.NEGATIVE_INFINITY;
    if (
      started >= month.end ||
      ended <= month.start ||
      trialEnded > month.start
    ) {
      continue;
    }
    // A month bills its subscriptions once, so what one has earned is the
    // share of the month it was subscribed for — as much of it as has gone by,
    // and no more than the part it was there for. Read per subscription rather
    // than once for the batch: a projection carries the whole month, and a
    // team that cancelled on the third has not earned the rest of it.
    const covered =
      Math.min(ended, elapsed.end) - Math.max(started, elapsed.start);
    const share = monthMs > 0 ? Math.max(0, covered) / monthMs : 0;
    // One subscription per team, the richest, like every other figure here.
    byAccount.set(
      subscription.accountId,
      Math.max(
        byAccount.get(subscription.accountId) ?? 0,
        (subscription.priceCents / 100) * share,
      ),
    );
  }

  for (const amount of byAccount.values()) {
    addToSplit(split, rates.convert({ amount, currency: "usd" }, elapsed.end));
  }
  split.teamsCount = byAccount.size;
  return split;
}

/**
 * Why Stripe raised an invoice, for the ones that are a subscription being
 * billed.
 *
 * Not the whole story for the monthly figures: the odd legacy or partner deal
 * is billed by hand, month after month, and those invoices carry the sales-led
 * reasons below instead. The reader takes both; what stays out is `upcoming` —
 * a preview, not an invoice — and pending-item sweeps, which duplicate what
 * the cycle will bill.
 */
const SUBSCRIPTION_BILLING_REASONS = new Set<string>([
  "subscription",
  "subscription_create",
  "subscription_cycle",
  "subscription_threshold",
  "subscription_update",
]);

/**
 * A period covering at least this long reads as a year's bill.
 *
 * Under a full year on purpose: an annual invoice raised a few weeks into the
 * period it covers, or prorated at conversion, still has to read as the
 * contract — where a monthly cycle or a one-month true-up never comes close.
 */
const ANNUAL_PERIOD_MS = 300 * 24 * 3600 * 1000;

/**
 * Under this, a stated period is a bookkeeping stamp rather than coverage.
 *
 * Sales invoices routinely carry the day they were raised as their period, or
 * a couple of days around it; read as real, a year's contract would amortize
 * into a single week.
 */
const STAMP_PERIOD_MS = 7 * 24 * 3600 * 1000;

/**
 * Above this, a stated period is a term rather than a month.
 *
 * A hand-raised invoice covering about a month is a monthly bill — legacy and
 * partner deals are billed that way — where one covering longer is a stretch
 * sold as a block, and belongs to the months it pays for.
 */
const MONTHLY_PERIOD_MS = 45 * 24 * 3600 * 1000;

/**
 * How long a mirror may go unswept before its figures stop being trusted.
 *
 * The cron runs daily, so a week of silence means it is not running — and a
 * mirror nothing reconciles drifts from Stripe invisibly.
 */
const STALE_MIRROR_MS = 7 * 24 * 3600 * 1000;

/**
 * The reasons an invoice is raised by a person rather than by a billing cycle.
 *
 * Sales-led deals are billed this way — a dashboard invoice or an accepted
 * quote, often carried by no subscription at all — whether the deal is an
 * annual contract or a legacy team invoiced by hand every month. Their
 * periods are frequently missing or degenerate, so they cannot be recognized
 * by coverage the way cycle invoices can.
 */
const SALES_LED_BILLING_REASONS = new Set<string>(["manual", "quote_accept"]);

/** A team Argos bills through Stripe, and how it is billed. */
type BilledTeam = {
  accountId: string;
  slug: string;
  name: string | null;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  interval: "month" | "year";
  /** What Stripe bills it in, or null on a subscription never synced for it. */
  currency: string | null;
  /**
   * What the plan itself costs over a period, as Stripe holds it — null on a
   * subscription Argos has not read the amount off yet, or one priced by tiers.
   */
  flatPrice: number | null;
  /**
   * What a period includes before anything is billed as overage: the
   * subscription's own quota when Stripe states one, the plan's otherwise —
   * the same order the usage is metered against.
   */
  includedScreenshots: number;
  /**
   * What one screenshot past the quota costs, in `currency` — null on a
   * subscription Stripe states no unit price for.
   *
   * Only ever read to price a projection on a period that has not gone over
   * yet: past that, what the overage has already cost says more, since it
   * carries the Storybook mix the period was actually billed at.
   */
  additionalScreenshotPrice: number | null;
  /** The same for a test minute: null on a team never charged for them. */
  additionalTestMinutePrice: number | null;
  /** The plan's name, which is what says whether its quota is worth printing. */
  planName: string;
};

/**
 * Every team on a paying Stripe subscription, and the interval it is billed on.
 *
 * Narrower than the subscription `getAccountBillings` resolves, deliberately: a
 * trial is dropped here where that one keeps it, because a trial is invoiced
 * nothing and this reads invoices. An account holding both a trial and a paid
 * subscription can therefore resolve a different plan on the two sides — the
 * paid one here, which is the one that produced the invoices.
 *
 * Granted plans are excluded for the same reason: they bill nothing, so no
 * invoice of theirs exists to find.
 */
export async function getBilledTeams(): Promise<BilledTeam[]> {
  const rows = (await Subscription.query()
    .select(
      "subscriptions.accountId",
      "subscriptions.stripeSubscriptionId",
      "subscriptions.currency",
      "accounts.slug",
      "accounts.name",
      "accounts.stripeCustomerId",
      "subscriptions.flatPrice",
      "subscriptions.includedScreenshots",
      "subscriptions.additionalScreenshotPrice",
      "subscriptions.additionalTestMinutePrice",
      "plan.interval",
      "plan.name as planName",
      "plan.includedScreenshots as planIncludedScreenshots",
    )
    .joinRelated("plan")
    .join("accounts", "accounts.id", "subscriptions.accountId")
    .whereNotNull("accounts.teamId")
    .whereNull("accounts.userId")
    .whereNull("accounts.forcedPlanId")
    .whereNotNull("accounts.stripeCustomerId")
    // A subscription Argos bills through GitHub raises no Stripe invoice, so
    // there is nothing to look up for it.
    .whereNotNull("subscriptions.stripeSubscriptionId")
    .whereRaw("?? < now()", "subscriptions.startDate")
    // `past_due` is in: the invoice was raised, and whether it clears is a
    // collection question rather than a revenue one.
    .whereIn("subscriptions.status", ["active", "past_due"])
    .where((query) =>
      query
        .whereNull("subscriptions.endDate")
        .orWhereRaw("?? >= now()", "subscriptions.endDate"),
    )
    .distinctOn("subscriptions.accountId")
    .orderBy("subscriptions.accountId")
    .orderBy("plan.includedScreenshots", "DESC")) as unknown as {
    accountId: string | number;
    slug: string;
    name: string | null;
    stripeSubscriptionId: string;
    stripeCustomerId: string;
    interval: "month" | "year";
    currency: string | null;
    flatPrice: number | null;
    includedScreenshots: number | null;
    additionalScreenshotPrice: number | null;
    additionalTestMinutePrice: number | null;
    planName: string;
    planIncludedScreenshots: number;
  }[];

  return rows.map((row) => ({
    accountId: String(row.accountId),
    slug: row.slug,
    name: row.name,
    stripeSubscriptionId: row.stripeSubscriptionId,
    stripeCustomerId: row.stripeCustomerId,
    interval: row.interval,
    currency: row.currency,
    flatPrice: row.flatPrice,
    includedScreenshots: row.includedScreenshots ?? row.planIncludedScreenshots,
    additionalScreenshotPrice: row.additionalScreenshotPrice,
    additionalTestMinutePrice: row.additionalTestMinutePrice,
    planName: row.planName,
  }));
}

/** How a month's breakdown names a team, and what it reads its usage off. */
type TeamCustomer = {
  accountId: string;
  slug: string;
  name: string | null;
};

/**
 * Every Stripe customer that is an Argos team, whether or not it still pays,
 * with what to call it on screen.
 *
 * Read over all team accounts rather than over the billed ones: a team that has
 * since churned keeps the invoices it was already sent, and a month it was
 * invoiced in would otherwise lose it — which is exactly the revenue a
 * comparison between two months exists to show. Personal accounts are left out,
 * so what they may have been invoiced never reaches a page about teams.
 */
export async function getTeamCustomers(): Promise<Map<string, TeamCustomer>> {
  const rows = (await Account.query()
    .select("id", "stripeCustomerId", "slug", "name")
    .whereNotNull("teamId")
    .whereNull("userId")
    .whereNotNull("stripeCustomerId")) as unknown as {
    id: string | number;
    stripeCustomerId: string;
    slug: string;
    name: string | null;
  }[];

  return new Map(
    rows.map((row) => [
      row.stripeCustomerId,
      { accountId: String(row.id), slug: row.slug, name: row.name },
    ]),
  );
}

/** The key a calendar month is filed under in the usage read below. */
function getMonthKey(month: Date): string {
  return month.toISOString().slice(0, 7);
}

/**
 * Screenshots consumed per team and per calendar month over the window.
 *
 * Cut in UTC like the months themselves, and keyed by the year and month
 * Postgres prints rather than by a timestamp: a truncated date read back
 * through the process's own timezone would file a bucket in the month next
 * door for every server not running on UTC.
 */
async function getMonthlyScreenshots(window: {
  from: Date;
  to: Date;
  /** The accounts the page will read, which is all it has lines for. */
  accountIds: string[];
}): Promise<Map<string, Map<string, number>>> {
  if (window.accountIds.length === 0) {
    return new Map();
  }

  const from = window.from.toISOString();
  const to = window.to.toISOString();
  const result = new Map<string, Map<string, number>>();

  const add = (accountId: string, month: string, count: number) => {
    const months = result.get(accountId) ?? new Map<string, number>();
    months.set(month, (months.get(month) ?? 0) + count);
    result.set(accountId, months);
  };

  // Two passes, like the billing aggregate this has to agree with: screenshots
  // hang off buckets, the units a recording is billed as hang off media
  // versions, and the two reach an account by different joins.
  const billedAt = bucketBilledAt("sb");
  const bucketMonth = `to_char(${billedAt} at time zone 'UTC', 'YYYY-MM')`;
  const bucketRows = (await knex
    .select("p.accountId")
    .select(knex.raw(`${bucketMonth} as "month"`))
    // Null until a bucket completes, and summed as-is by the billing figures
    // this sits beside.
    .select(knex.raw(`coalesce(sum(sb."screenshotCount"), 0) as "count"`))
    .from("screenshot_buckets as sb")
    .join("projects as p", "p.id", "sb.projectId")
    .whereIn("p.accountId", window.accountIds)
    .whereRaw(`${billedAt} >= ?`, [from])
    .whereRaw(`${billedAt} < ?`, [to])
    .groupBy("p.accountId", knex.raw(bucketMonth))) as unknown as {
    accountId: string | number;
    month: string;
    count: string | number;
  }[];
  for (const row of bucketRows) {
    add(String(row.accountId), row.month, Number(row.count));
  }

  // Billed on the day the upload completed, not the day the media row was
  // created: replacing a recording uploads a new version long after.
  const mediaMonth = `to_char(mv."uploadedAt" at time zone 'UTC', 'YYYY-MM')`;
  const mediaRows = (await knex
    .select("p.accountId")
    .select(knex.raw(`${mediaMonth} as "month"`))
    .select(knex.raw(`coalesce(sum(mv."billedUnits"), 0) as "count"`))
    .from(
      getBilledMediaUploadsQuery(
        knex("projects").select("id").whereIn("accountId", window.accountIds),
      ).as("mv"),
    )
    .join("projects as p", "p.id", "mv.projectId")
    .whereIn("p.accountId", window.accountIds)
    .where("mv.uploadedAt", ">=", from)
    .where("mv.uploadedAt", "<", to)
    .groupBy("p.accountId", knex.raw(mediaMonth))) as unknown as {
    accountId: string | number;
    month: string;
    count: string | number;
  }[];
  for (const row of mediaRows) {
    add(String(row.accountId), row.month, Number(row.count));
  }

  return result;
}

/** What one invoice contributed, in the currency it was raised in. */
export type InvoiceRevenue = { amount: number; currency: string };

/**
 * What one mirrored invoice contributed to revenue, in the currency's main
 * unit.
 *
 * Excluding tax, because VAT collected on behalf of a state is not revenue, and
 * net of credit notes, because an invoice refunded after the fact keeps its
 * `amount_paid` intact — reading that field alone would count money that was
 * given back. Both sides of that subtraction are ex-tax: the credited amount
 * is resolved at ingest from the credit notes themselves, so a fully refunded
 * taxed invoice nets to zero rather than to minus its VAT.
 */
export function getInvoiceRevenue(
  invoice: InvoiceTaxAmounts & {
    currency: string;
    creditedAmountExcludingTax: number;
  },
): InvoiceRevenue {
  return {
    // Stripe states amounts in the currency's minor unit.
    amount:
      (getInvoiceTotalExcludingTax(invoice) -
        invoice.creditedAmountExcludingTax) /
      100,
    currency: invoice.currency,
  };
}

type InvoiceTaxAmounts = {
  total: number;
  totalExcludingTax: number | null;
  /** The listed taxes added up — the fallback when no pre-tax total exists. */
  totalTaxesAmount: number | null;
};

/**
 * A mirrored invoice's total before tax, in Stripe's minor unit.
 *
 * `totalExcludingTax` is null on invoices Stripe states no pre-tax total for.
 * The taxes it listed are taken off the total instead: falling back to `total`
 * alone would count the VAT of every invoice that collected some as if it were
 * none.
 */
export function getInvoiceTotalExcludingTax(
  invoice: InvoiceTaxAmounts,
): number {
  return (
    invoice.totalExcludingTax ?? invoice.total - (invoice.totalTaxesAmount ?? 0)
  );
}

/**
 * An invoice's contribution in euros at the fixed rate: dollars at
 * `EUR_PER_USD`, euros as they are. Stripe raises them in one or the other and
 * never anything else; a third currency would land at parity.
 *
 * What the other staff pages convert at. The revenue page reads the rates
 * Stripe settled at instead, through `getEurRates`.
 */
export function toEuros(revenue: InvoiceRevenue): number {
  return revenue.currency === "usd"
    ? revenue.amount * EUR_PER_USD
    : revenue.amount;
}

/** An amount brought into euros, with how it got there. */
type Converted = {
  euros: number;
  /** True when it was raised in another currency. */
  foreign: boolean;
  /** True when no settled rate could be read, and `EUR_PER_USD` was used. */
  fixed: boolean;
};

/** The rates Stripe settled payments at, and how to convert with them. */
type EurRates = {
  /**
   * An amount in euros: at `ownRate` when its invoice was settled through
   * Stripe, else at the settled rate nearest to `at` in its currency, else at
   * the fixed rate.
   */
  convert: (
    revenue: InvoiceRevenue,
    at: number,
    ownRate?: number | null,
  ) => Converted;
};

/**
 * Every rate Stripe settled an invoice's payments into euros at.
 *
 * Read over the whole mirror rather than the window a page reads: the nearest
 * rate to an invoice paid out of band can sit on either side of it, and the
 * month breakdown has to convert exactly as the month's figure did.
 */
async function getEurRates(): Promise<EurRates> {
  const rows = (await StripeInvoice.query()
    .select("currency", "eurRate", "finalizedAt")
    .whereNotNull("eurRate")
    .whereNotNull("finalizedAt")) as unknown as {
    currency: string;
    eurRate: number;
    finalizedAt: string;
  }[];
  const byCurrency = Map.groupBy(
    rows.map((row) => ({
      currency: row.currency,
      rate: row.eurRate,
      at: new Date(row.finalizedAt).getTime(),
    })),
    (row) => row.currency,
  );

  const getNearestRate = (currency: string, at: number): number | null => {
    let nearest: { rate: number; distance: number } | null = null;
    for (const settled of byCurrency.get(currency) ?? []) {
      const distance = Math.abs(settled.at - at);
      if (!nearest || distance < nearest.distance) {
        nearest = { rate: settled.rate, distance };
      }
    }
    return nearest?.rate ?? null;
  };

  return {
    convert: (revenue, at, ownRate) => {
      if (revenue.currency === REPORTING_CURRENCY) {
        return { euros: revenue.amount, foreign: false, fixed: false };
      }
      const rate = ownRate ?? getNearestRate(revenue.currency, at);
      if (rate !== null) {
        return { euros: revenue.amount * rate, foreign: true, fixed: false };
      }
      return { euros: toEuros(revenue), foreign: true, fixed: true };
    },
  };
}

function createSplit(): StaffRevenueSplit {
  return { revenue: 0, teamsCount: 0, foreignRevenue: 0, fixedRateRevenue: 0 };
}

/** Add an amount to a split, in euros, tracking what was converted. */
function addToSplit(split: StaffRevenueSplit, converted: Converted): void {
  split.revenue += converted.euros;
  if (converted.foreign) {
    split.foreignRevenue += converted.euros;
  }
  if (converted.fixed) {
    split.fixedRateRevenue += converted.euros;
  }
}

/** One invoice a contract's worth is read from. */
type StaffContractInvoice = {
  /** Net of tax and credit notes, in the currency it was raised in. */
  amount: number;
  currency: string;
  /** When it took effect. */
  invoicedAt: Date;
  /**
   * The stretch its money pays for: the contract year it was sold for, for
   * an upsell raised during it.
   */
  coveredFrom: Date;
  coveredUntil: Date;
  /** True while it is raised but not yet cleared. */
  awaitingPayment: boolean;
};

/**
 * What a contract's running term has consumed, and where that lands by the
 * renewal if it carries on at the rate it has run so far.
 *
 * The term rather than the month: a yearly quota resets once a year, so what
 * says whether a contract is about to be re-priced is the whole year against
 * the whole quota — the question a renewal is negotiated on.
 */
type StaffContractUsage = {
  /** The term the figures below are read over, and the day it renews on. */
  periodFrom: Date;
  periodEndsAt: Date;
  /** Screenshots consumed since the term opened. */
  screenshotsCount: number;
  /** What the term includes before overage is billed. */
  includedScreenshots: number;
  /** Billable test minutes since the term opened, charged or not. */
  testMinutesCount: number;
  /** What the term includes of them. Null when the contract states none. */
  includedTestMinutes: number | null;
  /** What the overage run up so far comes to, in euros. */
  additionalCost: number;
  /**
   * That same overage in the currency Stripe prices it in — what the contract's
   * own column adds it to, where the euro figure above is what the page's
   * monthly rate is built from.
   */
  additionalPrice: StaffRevenuePrice;
  /** Where the count lands by the renewal, at the rate the term has run at. */
  projectedScreenshotsCount: number;
  /** Where the test minutes land by the renewal, at the same rate. */
  projectedTestMinutesCount: number;
  /** Those of them charged past the included ones. */
  projectedAdditionalTestMinutesCount: number;
  /** What the projected overage of both would come to, in euros. */
  projectedAdditionalCost: number;
};

/** One annual contract, and the invoices its figure is read from. */
type StaffYearlyContract = {
  /** The team's slug, which names its pages. */
  slug: string;
  /** The team's display name, when it has one. */
  name: string | null;
  /** The Stripe customer the contract is billed on. */
  stripeCustomerId: string;
  /**
   * The contract's invoices added up, in euros. Null when the team is billed
   * yearly but no invoice of its contract could be found — an anomaly worth
   * seeing rather than hiding.
   */
  amount: number | null;
  /**
   * What the contract is worth per month, in euros: each invoice over the
   * calendar months it covers, so a year's term is its total over twelve.
   */
  monthlyRevenue: number;
  /** The invoices it is worth, newest first. */
  invoices: StaffContractInvoice[];
  /** True when any invoice found is still awaiting payment. */
  awaitingPayment: boolean;
  /**
   * What the team's running term has consumed, and where it lands — null when
   * no yearly subscription of the team's can be read for it: one no longer
   * billed, one on a plan nothing is metered against, or a contract invoiced by
   * hand with no subscription behind it.
   */
  usage: StaffContractUsage | null;
};

/**
 * How far back the contract scan reaches beyond the reported window.
 *
 * A renewal raised a year before the window can still be paying for its first
 * months, so the invoices that cover a month are not only the ones raised in
 * it.
 */
const CONTRACT_SCAN_MS = 400 * 24 * 3600 * 1000;

/** The parts of a mirrored invoice the classification reads. */
export type ClassifiableInvoice = {
  billingReason: string | null;
  stripeCreatedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
};

/**
 * The stretch an invoice states it covers, or null when it states none worth
 * reading.
 *
 * A period of a few days is a bookkeeping stamp rather than coverage — sales
 * invoices carry those routinely — and reading one as real would amortize a
 * year's contract into a single week.
 */
function getStatedPeriod(
  invoice: ClassifiableInvoice,
): { start: number; end: number } | null {
  if (invoice.periodStart === null || invoice.periodEnd === null) {
    return null;
  }
  const start = new Date(invoice.periodStart).getTime();
  const end = new Date(invoice.periodEnd).getTime();
  return end - start >= STAMP_PERIOD_MS ? { start, end } : null;
}

/** How an invoice was billed, which is what decides where it is reported. */
export type InvoiceKind =
  /** A contract, paying for a stretch: reported over the months it covers. */
  | { kind: "contract"; coverage: { start: number; end: number } }
  /** Everything else: reported in the month it was raised. */
  | { kind: "monthly" };

/**
 * How an invoice is reported, read from the invoice alone.
 *
 * Never from the customer's subscription today: an invoice is a fact of the
 * month it was raised in, and a team that converts, churns or is billed by
 * hand must not rewrite what it was already sent. What makes a contract is
 * either a stretch of about a year, whatever Stripe filed the invoice under,
 * or a sales-led invoice — those are how deals negotiated outside the
 * self-serve flow arrive, and their periods are often a stamp or absent.
 */
export function classifyInvoice(
  invoice: ClassifiableInvoice,
  options: {
    /**
     * Whether this customer has a bill covering a term elsewhere in the scan.
     *
     * What tells a renewal stated without any period — how sales-led annual
     * deals routinely arrive — from a one-off raised by hand: the first
     * belongs to a customer Argos bills in terms, the second does not.
     */
    customerHasTerm: boolean;
  },
): InvoiceKind {
  const issued = new Date(invoice.stripeCreatedAt).getTime();
  const period = getStatedPeriod(invoice);

  if (period && period.end - period.start >= ANNUAL_PERIOD_MS) {
    // Stamped in arrears — its period ends by the day it was raised — reads as
    // collecting for the year ahead rather than paying for one already over.
    return period.end > issued
      ? { kind: "contract", coverage: period }
      : { kind: "contract", coverage: yearFrom(issued) };
  }

  // Longer than a month, whatever raised it: an upgrade prorated to the end of
  // a term arrives as a `subscription_update` covering the months that remain,
  // and belongs to them rather than to the day it was raised.
  if (period && period.end - period.start > MONTHLY_PERIOD_MS) {
    return {
      kind: "contract",
      // Stamped in arrears — its period ends by the day it was raised — reads
      // as collecting for the stretch ahead rather than paying for one over.
      // The same stretch, not a year: a quarter billed late is a quarter, and
      // stretching it to a year would let it supersede the contract it sits
      // inside.
      coverage: period.end > issued ? period : shiftForward(period, issued),
    };
  }

  const isSalesLed =
    invoice.billingReason !== null &&
    SALES_LED_BILLING_REASONS.has(invoice.billingReason);
  if (isSalesLed && !period) {
    return options.customerHasTerm
      ? { kind: "contract", coverage: yearFrom(issued) }
      : { kind: "monthly" };
  }
  return { kind: "monthly" };
}

/** The same stretch, starting when the invoice was raised. */
function shiftForward(
  period: { start: number; end: number },
  issued: number,
): { start: number; end: number } {
  return { start: issued, end: issued + (period.end - period.start) };
}

/** A year from `issued`, for a contract invoice that states no usable one. */
function yearFrom(issued: number): { start: number; end: number } {
  const end = new Date(issued);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return { start: issued, end: end.getTime() };
}

/**
 * What the running month is on course to come to, once everything it has not
 * billed yet is counted.
 *
 * The month itself reports what was invoiced, which is why it reads low all
 * month and only catches up on the last cycle of it. This is the other
 * question — what the month will be worth — and the three figures below are
 * the same three, each carried to the end of the month rather than stopped at
 * today.
 */
type StaffRevenueProjection = {
  /** The four below, added up. */
  revenue: number;
  /** Invoiced so far, plus the bills the cycles have not raised yet. */
  monthlyPlans: number;
  /** A whole month of the contracts, not the share of it that has gone by. */
  yearlyPlans: number;
  /** The overage invoiced at the renewals so far: nothing is projected. */
  annualOverage: number;
  /** A whole month of Marketplace, on the same basis. */
  githubPlans: number;
  /**
   * The part of `monthlyPlans` no invoice exists for: what the subscriptions
   * still to be billed have run up so far, which is a floor rather than a
   * forecast — their usage keeps accruing until the cycle closes.
   */
  estimated: number;
};

/** What Argos invoiced, and the annual contracts behind the yearly figures. */
export type StaffRevenue = {
  /** Oldest first, the running month last. */
  months: StaffRevenueMonth[];
  /** The contracts behind the yearly figures, largest first. */
  yearlyContracts: StaffYearlyContract[];
  /** Where the running month is heading, beside what it has billed. */
  projection: StaffRevenueProjection;
  /** The fixed rate a conversion falls back to, which the page names. */
  fixedEurPerUsd: number;
};

/**
 * What the team is on today, for the columns that describe the plan rather
 * than the bill: its price, its quota, and the name that says whether the
 * quota is worth printing beside a count.
 *
 * Null throughout for a team no longer billed — a churned one keeps its
 * invoices, but there is no plan of its left to describe.
 */
function getPlanColumns(team: BilledTeam | undefined): {
  planPrice: StaffRevenuePrice | null;
  includedScreenshots: number | null;
  planName: string | null;
} {
  if (!team) {
    return { planPrice: null, includedScreenshots: null, planName: null };
  }
  // Stripe states every amount per billing period, and a yearly subscription's
  // period is a year. Every figure on this line is a month's, so the price is
  // brought back to one — the same reading the staff tables hold everywhere.
  const months = team.interval === "year" ? 12 : 1;
  return {
    planPrice:
      team.flatPrice === null
        ? null
        : {
            amount: team.flatPrice / months,
            currency: team.currency ?? REPORTING_CURRENCY,
          },
    // Not divided the way the price is, and not reported at all off a monthly
    // cycle: a quota resets once a period, so a year's has no share that a
    // month's usage could be read against. Stating a twelfth of it would
    // invent a limit the team is never metered on.
    includedScreenshots: months === 1 ? team.includedScreenshots : null,
    planName: team.planName,
  };
}

/**
 * The bills the running month is still waiting on, priced off the usage so far.
 *
 * A team whose cycle falls on the 30th has been invoiced nothing on the 12th,
 * and the month reads as if it had left. These are the lines that say
 * otherwise: one per team billed by the month that Stripe has not billed yet,
 * carrying what the subscription is on course to be invoiced — the plan's own
 * amount plus the overage the running period has accumulated, which is the
 * same reading the team directory prices that period at.
 *
 * They are estimates, so they are kept out of every figure the month reports.
 * What they are worth is what the cycle has not decided yet: usage still to
 * come, a credit note, a plan changed mid-month.
 */
async function getEstimatedBills(options: {
  billedTeams: BilledTeam[];
  /** The month the estimates are reported in, which bounds when they fall. */
  runningMonth: { start: number; end: number };
  rates: EurRates;
}): Promise<StaffRevenueMonthTeam[]> {
  const pending = options.billedTeams.filter(
    // Monthly cycles alone: a yearly contract is not owed a bill every month,
    // and it has a table of its own that says what it is worth.
    (team) => team.interval === "month",
  );

  if (pending.length === 0) {
    return [];
  }

  // Which cycles can still bill this month is a question the subscriptions
  // answer on their own, off an index. The usage aggregate below is the
  // heaviest read on the page, so it is asked only about the teams that can
  // produce a line at all — on the last days of a month, a handful of them.
  const subscriptions = await Subscription.query().whereIn(
    "stripeSubscriptionId",
    pending.map((team) => team.stripeSubscriptionId),
  );
  const subscriptionByAccountId = new Map(
    subscriptions.map((subscription) => [subscription.accountId, subscription]),
  );
  const now = new Date();
  const due = pending.filter((team) => {
    const subscription = subscriptionByAccountId.get(team.accountId);
    return (
      subscription !== undefined &&
      subscription.getPeriodEnd(now, "month").getTime() <
        options.runningMonth.end
    );
  });

  if (due.length === 0) {
    return [];
  }

  const accounts = await Account.query().findByIds(
    due.map((team) => team.accountId),
  );
  const billings = await getAccountBillings(accounts);
  const bills: StaffRevenueMonthTeam[] = [];

  for (const team of due) {
    const billing = billings.get(team.accountId);
    const period = billing?.periodUsage?.billingPeriods.find(
      (billingPeriod) => !billingPeriod.closed,
    );
    // A cycle that closes after this month bills in the next one, not in this
    // one — which is the whole test, and the only one worth making. It covers
    // the team whose cycle already came round, whether or not the mirror has
    // its invoice yet: the period has rolled over either way. Reading the
    // month's invoices instead would suppress the cycle bill of a team that
    // was sent a mid-month proration, whose own bill is still to come.
    if (period && period.endsAt.getTime() >= options.runningMonth.end) {
      continue;
    }
    // Two ways a subscription has nothing to estimate from, and neither is
    // worth a guess. No amount on file: the plan's own price is most of a
    // bill, so quoting the overage alone would report a team about to be
    // invoiced as owing next to nothing — and a figure of ours would read
    // exactly like the ones beside it, which are read off Stripe. No running
    // period: the plan is not metered by usage, so nothing here knows when its
    // cycle bills, and a flat bill left out of the month beats one dated by
    // guesswork.
    if (!billing || !period || billing.flatPrice === null) {
      continue;
    }

    // The amount and the period are read off the subscription the billing
    // resolved, the currency and the plan off the one the team read resolved,
    // and the two queries do not pick from the same shortlist — a trial counts
    // for one and not the other. Where they disagree on the interval they have
    // disagreed on the subscription, and the price would be a year's stamped
    // into a month.
    if (billing.plan?.interval !== "month") {
      continue;
    }

    const revenue = {
      amount: getEstimatedPeriodAmount({
        flatPrice: billing.flatPrice,
        addOns: billing.addOns,
        period,
      }),
      currency: team.currency ?? REPORTING_CURRENCY,
    };
    bills.push({
      slug: team.slug,
      name: team.name,
      stripeCustomerId: team.stripeCustomerId,
      amount: revenue.amount,
      currency: revenue.currency,
      revenue: options.rates.convert(revenue, now.getTime()).euros,
      screenshotsCount: period.screenshotsCount,
      testMinutesCount: period.testMinutesCount,
      ...getPlanColumns(team),
      invoices: [],
      // The anniversary the period closes on, which is the day the cycle bills.
      estimatedAt: period.endsAt,
    });
  }

  return bills;
}

/**
 * What each annual contract's running term has consumed, keyed by the customer
 * it is billed on.
 *
 * Read off `getAccountBillings`, the same pass the team directory prices a
 * period with, so the count a contract is quoted against here is the one the
 * team's own pages state. It costs a scan of two terms of usage per team,
 * which is why it is asked about the yearly teams alone — a dozen rows, where
 * the monthly book is hundreds.
 */
async function getContractUsages(
  billedTeams: BilledTeam[],
  rates: EurRates,
): Promise<Map<string, StaffContractUsage>> {
  const usages = new Map<string, StaffContractUsage>();
  const now = Date.now();
  const yearlyTeams = billedTeams.filter((team) => team.interval === "year");

  if (yearlyTeams.length === 0) {
    return usages;
  }

  const accounts = await Account.query().findByIds(
    yearlyTeams.map((team) => team.accountId),
  );
  const billings = await getAccountBillings(accounts);

  for (const team of yearlyTeams) {
    const billing = billings.get(team.accountId);
    // A plan nothing is metered against has no usage to report and no overage
    // to project — a flat contract is worth its invoices and nothing else.
    if (!billing?.periodUsage || billing.includedScreenshots === null) {
      continue;
    }
    // The two reads shortlist subscriptions differently — a trial counts for
    // one and not the other — so a disagreement on the interval is a
    // disagreement on the subscription, and the term would be a month's usage
    // stretched over a year.
    if (billing.plan?.interval !== "year") {
      continue;
    }

    const period = billing.periodUsage.billingPeriods.find(
      (billingPeriod) => !billingPeriod.closed,
    );
    if (!period) {
      continue;
    }

    // How much of the term the count was measured over, and how much of it
    // there is — `to` is the moment the period was read, so the two are the
    // ratio the trend is carried forward at.
    const elapsed = period.to.getTime() - period.from.getTime();
    const term = period.endsAt.getTime() - period.from.getTime();
    if (elapsed <= 0 || term <= 0) {
      continue;
    }

    const included = billing.includedScreenshots;
    const project = (count: number) => Math.round((count * term) / elapsed);
    const projectedScreenshotsCount = project(period.screenshotsCount);
    const projectedTestMinutesCount = project(period.testMinutesCount);
    // Storybook screenshots are billed at their own rate, and nothing here
    // carries the split they were consumed in — so the overage already run up
    // is what states the blend, at the price the term is actually billed at.
    // Only a term that has gone over states one; before that the neutral price
    // is the closest thing there is, and it is what nearly every screenshot
    // past a quota is billed at.
    const additional = Math.max(0, period.screenshotsCount - included);
    const unitPrice =
      additional > 0
        ? period.additionalScreenshotCost / additional
        : (team.additionalScreenshotPrice ?? 0);
    const projectedAdditional = Math.max(
      0,
      projectedScreenshotsCount - included,
    );
    const projectedTestMinutes = computeAdditionalTestMinutes({
      minutes: projectedTestMinutesCount,
      included: billing.includedTestMinutes,
      price: team.additionalTestMinutePrice,
    });
    const currency = team.currency ?? REPORTING_CURRENCY;
    const priceInEuros = (amount: number) =>
      rates.convert({ amount, currency }, now).euros;

    usages.set(team.stripeCustomerId, {
      periodFrom: period.from,
      periodEndsAt: period.endsAt,
      screenshotsCount: period.screenshotsCount,
      includedScreenshots: included,
      testMinutesCount: period.testMinutesCount,
      includedTestMinutes: billing.includedTestMinutes,
      additionalCost: priceInEuros(period.additionalUsageCost),
      additionalPrice: {
        amount: period.additionalUsageCost,
        currency,
      },
      projectedScreenshotsCount,
      projectedTestMinutesCount,
      projectedAdditionalTestMinutesCount: projectedTestMinutes.count,
      projectedAdditionalCost: priceInEuros(
        projectedAdditional * unitPrice + projectedTestMinutes.cost,
      ),
    });
  }

  return usages;
}

/** Raised by the reader when the mirror cannot answer for the window asked. */
export class MirrorCoverageError extends Error {}

/**
 * What the mirror has to have been swept for before a window can be read off
 * it: deep enough to hold the contracts that pay for the window's first month,
 * and recently enough that what it holds is still current. A mirror failing
 * either reports zeros that read as figures.
 */
async function assertMirrorCovers(scanStart: Date, now: Date): Promise<void> {
  const [deepestSync, freshestSync] = await Promise.all([
    StripeInvoiceSync.query().orderBy("sinceDate", "asc").first(),
    StripeInvoiceSync.query().orderBy("completedAt", "desc").first(),
  ]);

  if (!deepestSync || new Date(deepestSync.sinceDate) > scanStart) {
    throw new MirrorCoverageError(
      "The Stripe invoice mirror was never swept deep enough for this window. Run stripe/bin/sync-stripe-invoices with a deeper window to backfill it.",
    );
  }
  invariant(freshestSync, "a deepest sync means there is a freshest one");
  if (
    now.getTime() - new Date(freshestSync.completedAt).getTime() >
    STALE_MIRROR_MS
  ) {
    throw new MirrorCoverageError(
      `The Stripe invoice mirror has not been swept since ${freshestSync.completedAt}: the stripe-invoice-sync cron is not running.`,
    );
  }
}

/** A mirrored invoice as the revenue page reads it. */
type RevenueRow = RevenueInvoice & {
  /** Euros per unit of its currency, as Stripe settled it, when it did. */
  eurRate: number | null;
};

/** Under a cent: what a line's share is once credit notes cancel it. */
function isZero(amount: number): boolean {
  return Math.abs(amount) < 0.005;
}

/**
 * The teams' invoices that took effect over a window, with their lines.
 *
 * Filed by when they took effect rather than when Stripe drafted them: a
 * cycle's draft waits an hour before it is finalized, and a hand-made one can
 * sit for days. A row read before lines were mirrored makes the whole read
 * fail rather than report it as nothing.
 */
async function getRevenueInvoices(window: {
  from: Date;
  to: Date;
  /** The customers that are Argos teams: nobody else's invoice is read. */
  teamCustomers: Map<string, TeamCustomer>;
  /** Only these customers' invoices, when given. */
  customerIds?: string[];
}): Promise<RevenueRow[]> {
  const takenEffect = `coalesce("finalizedAt", "stripeCreatedAt")`;
  const query = StripeInvoice.query()
    .whereIn("status", REVENUE_INVOICE_STATUSES)
    .whereIn("billingReason", [
      ...SUBSCRIPTION_BILLING_REASONS,
      ...SALES_LED_BILLING_REASONS,
    ])
    .whereRaw(`${takenEffect} >= ?`, [window.from.toISOString()])
    .whereRaw(`${takenEffect} < ?`, [window.to.toISOString()]);
  if (window.customerIds) {
    query.whereIn("stripeCustomerId", window.customerIds);
  }
  const rows = (await query).filter((row) =>
    window.teamCustomers.has(row.stripeCustomerId),
  );

  return rows.map((row) => {
    if (row.lines === null || row.finalizedAt === null) {
      throw new MirrorCoverageError(
        "The Stripe invoice mirror holds invoices read before their lines were. Run stripe/bin/sync-stripe-invoices with a deep window (1200 days) to re-read them.",
      );
    }
    return {
      stripeInvoiceId: row.stripeInvoiceId,
      stripeCustomerId: row.stripeCustomerId,
      status: row.status,
      currency: row.currency,
      finalizedAt: new Date(row.finalizedAt).toISOString(),
      creditedAmountExcludingTax: row.creditedAmountExcludingTax,
      lines: row.lines,
      eurRate: row.eurRate,
    };
  });
}

/** An entry in euros, at the rate its invoice was settled at. */
function convertEntry(
  rates: EurRates,
  entry: RevenueEntry<RevenueRow>,
): Converted {
  return rates.convert(
    { amount: entry.amount, currency: entry.invoice.currency },
    new Date(entry.invoice.finalizedAt).getTime(),
    entry.invoice.eurRate,
  );
}

/**
 * The teams behind one month of the monthly plans, largest first.
 *
 * Read a month at a time, on the month a reader opens, rather than beside the
 * figures: a line carries the usage its team got through, and pricing thirteen
 * months of that to draw one is the difference between a page that reads a
 * handful of rows and one that walks every screenshot bucket of the year.
 * Bounded to the month's own customers, it is the shape the
 * `(projectId, createdAt)` index was built for.
 *
 * The running month also carries the bills its cycles have not raised yet.
 */
export async function getStaffRevenueMonthTeams(
  month: Date,
): Promise<StaffRevenueMonthTeam[]> {
  const now = new Date();
  const start = startOfUTCMonth(month, 0);
  const end = startOfUTCMonth(month, 1);
  const bound = { start: start.getTime(), end: end.getTime() };
  const scanStart = new Date(bound.start - CONTRACT_SCAN_MS);

  await assertMirrorCovers(scanStart, now);

  const [teamCustomers, billedTeams, rates] = await Promise.all([
    getTeamCustomers(),
    getBilledTeams(),
    getEurRates(),
  ]);
  const monthRows = await getRevenueInvoices({
    from: start,
    to: end,
    teamCustomers,
  });
  const customerIds = [
    ...new Set(monthRows.map((row) => row.stripeCustomerId)),
  ];
  // The customers' invoices over the stretch the whole page reads, up to the
  // running month: a one-off is a monthly bill or part of a contract by the
  // customer's yearly lines around it, so it has to be read against the same
  // ones the month's figure was.
  const rows =
    customerIds.length === 0
      ? []
      : await getRevenueInvoices({
          from: scanStart,
          to: startOfUTCMonth(now, 1),
          teamCustomers,
          customerIds,
        });

  // The month's monthly lines, one sum per invoice.
  const invoices = new Map<string, { invoice: RevenueRow; amount: number }>();
  for (const entry of readRevenueEntries(rows)) {
    if (
      entry.kind !== "monthly" ||
      entry.at < bound.start ||
      entry.at >= bound.end
    ) {
      continue;
    }
    const read = invoices.get(entry.invoice.stripeInvoiceId) ?? {
      invoice: entry.invoice,
      amount: 0,
    };
    read.amount += entry.amount;
    invoices.set(entry.invoice.stripeInvoiceId, read);
  }

  const accountIds = customerIds
    .map((customerId) => teamCustomers.get(customerId)?.accountId)
    .filter((accountId) => accountId !== undefined);
  const [screenshots, testMinutes] = await Promise.all([
    getMonthlyScreenshots({ from: start, to: end, accountIds }),
    getBillableTestMinutesByAccountId({ from: start, to: end, accountIds }),
  ]);
  const monthKey = getMonthKey(start);
  const billedTeamsByCustomer = new Map(
    billedTeams.map((team) => [team.stripeCustomerId, team]),
  );

  const teams = new Map<string, StaffRevenueMonthTeam>();
  for (const { invoice, amount } of invoices.values()) {
    const team = teamCustomers.get(invoice.stripeCustomerId);
    // A zero bill is not a team being invoiced.
    if (!team || isZero(amount)) {
      continue;
    }
    const revenue = { amount, currency: invoice.currency };
    const invoicedAt = new Date(invoice.finalizedAt);

    // A team invoiced twice in one month is one team, one line deeper.
    let teamRow = teams.get(invoice.stripeCustomerId);
    if (!teamRow) {
      teamRow = {
        slug: team.slug,
        name: team.name,
        stripeCustomerId: invoice.stripeCustomerId,
        amount: 0,
        currency: revenue.currency,
        revenue: 0,
        screenshotsCount: screenshots.get(team.accountId)?.get(monthKey) ?? 0,
        testMinutesCount: testMinutes.get(team.accountId) ?? 0,
        ...getPlanColumns(billedTeamsByCustomer.get(invoice.stripeCustomerId)),
        invoices: [],
        estimatedAt: null,
      };
      teams.set(invoice.stripeCustomerId, teamRow);
    }
    teamRow.amount += revenue.amount;
    if (teamRow.currency !== revenue.currency) {
      // Mixed currencies make the original sum meaningless; the euro figure
      // still holds.
      teamRow.currency = null;
    }
    teamRow.revenue += rates.convert(
      revenue,
      invoicedAt.getTime(),
      invoice.eurRate,
    ).euros;
    teamRow.invoices.push({
      amount: revenue.amount,
      currency: revenue.currency,
      invoicedAt,
    });
  }

  // The query reads the mirror in no particular order.
  for (const team of teams.values()) {
    team.invoices.sort(
      (a, b) => b.invoicedAt.getTime() - a.invoicedAt.getTime(),
    );
  }

  const estimates =
    bound.start === startOfUTCMonth(now, 0).getTime()
      ? await getEstimatedBills({ billedTeams, runningMonth: bound, rates })
      : [];

  // Largest first: the breakdown is read to see who made the month.
  return [...teams.values(), ...estimates].sort(
    (a, b) => b.revenue - a.revenue,
  );
}

/** A contract line, in euros, with the stretch it is spread over. */
type YearlyRead = {
  invoice: RevenueRow;
  amount: number;
  euros: Converted;
  coverage: { start: number; end: number };
};

/**
 * What Argos invoiced over the last `monthCount` calendar months, along with
 * the annual contracts the yearly figures are made of.
 *
 * Read from the `stripe_invoices` mirror, line by line: a month's bill counts
 * in the month its invoice took effect, a contract is spread over the months
 * it pays for, and the overage a year ran up counts in the month the renewal
 * billed it. Nothing consults what plan a team is on today, so a conversion, a
 * churn or a hand-billed deal cannot rewrite a month already reported.
 */
export async function getStaffRevenue(
  monthCount: number,
): Promise<StaffRevenue> {
  invariant(
    monthCount >= 1 && monthCount <= MAX_MONTHS,
    `monthCount must be between 1 and ${MAX_MONTHS}`,
  );

  const now = new Date();
  const reported = Array.from({ length: monthCount }, (_, index) =>
    startOfUTCMonth(now, index - monthCount + 1),
  );
  const end = startOfUTCMonth(now, 1);
  const first = reported[0];
  invariant(first, "at least one month is reported");
  const scanStart = new Date(first.getTime() - CONTRACT_SCAN_MS);

  const [teamCustomers, billedTeams, marketplaceSubscriptions, rates] =
    await Promise.all([
      getTeamCustomers(),
      getBilledTeams(),
      getMarketplaceSubscriptions(),
      getEurRates(),
    ]);

  await assertMirrorCovers(scanStart, now);

  const rows = await getRevenueInvoices({
    from: scanStart,
    to: end,
    teamCustomers,
  });

  // A month is a calendar month for the bills raised in it, and only as long
  // as it has been for the contracts spread over it: a contract's share of a
  // month still filling has to be as partial as the invoices beside it, while
  // a bill raised a second ago still belongs to the month it was raised in.
  const monthBounds = reported.map((start, index) => ({
    start: start.getTime(),
    end: (reported[index + 1] ?? end).getTime(),
  }));
  const amortizeBounds = monthBounds.map((bound) => ({
    start: bound.start,
    end: Math.min(bound.end, now.getTime()),
  }));
  const runningIndex = reported.length - 1;
  const runningMonth = monthBounds[runningIndex];
  invariant(runningMonth, "the running month is one of the reported ones");

  const monthlySplits = reported.map(() => createSplit());
  const monthlyByCustomer = reported.map(() => new Map<string, number>());
  const overageSplits = reported.map(() => createSplit());
  const overageByCustomer = reported.map(() => new Map<string, number>());
  const yearlySplits = reported.map(() => createSplit());
  const yearlyCustomers = reported.map(() => new Set<string>());
  /** The contracts over the whole running month, for the projection. */
  const projectedYearly = createSplit();
  const yearlyReads: YearlyRead[] = [];

  for (const entry of readRevenueEntries(rows)) {
    const euros = convertEntry(rates, entry);

    if (entry.kind === "yearly") {
      const { coverage } = entry;
      const termMs = coverage.end - coverage.start;
      if (termMs <= 0) {
        continue;
      }
      yearlyReads.push({
        invoice: entry.invoice,
        amount: entry.amount,
        euros,
        coverage,
      });
      for (const [index, bound] of amortizeBounds.entries()) {
        const overlap =
          Math.min(coverage.end, bound.end) -
          Math.max(coverage.start, bound.start);
        if (overlap <= 0) {
          continue;
        }
        const split = yearlySplits[index];
        const customers = yearlyCustomers[index];
        invariant(split && customers, "bounds and splits are built together");
        addToSplit(split, {
          ...euros,
          euros: (euros.euros * overlap) / termMs,
        });
        customers.add(entry.invoice.stripeCustomerId);
      }
      // A whole month of it, where the running month's own share is partial
      // by design.
      const monthOverlap =
        Math.min(coverage.end, runningMonth.end) -
        Math.max(coverage.start, runningMonth.start);
      if (monthOverlap > 0) {
        addToSplit(projectedYearly, {
          ...euros,
          euros: (euros.euros * monthOverlap) / termMs,
        });
      }
      continue;
    }

    // A bill belongs to the month it took effect in, and only the reported
    // window holds months to file it in.
    const index = monthBounds.findIndex(
      (bound) => entry.at >= bound.start && entry.at < bound.end,
    );
    if (index === -1) {
      continue;
    }
    const isOverage = entry.kind === "annualOverage";
    const split = (isOverage ? overageSplits : monthlySplits)[index];
    const byCustomer = (isOverage ? overageByCustomer : monthlyByCustomer)[
      index
    ];
    invariant(split && byCustomer, "bounds and splits are built together");
    addToSplit(split, euros);
    byCustomer.set(
      entry.invoice.stripeCustomerId,
      (byCustomer.get(entry.invoice.stripeCustomerId) ?? 0) + euros.euros,
    );
  }

  // Two usage reads over two disjoint sets — the monthly cycles about to bill,
  // and the annual terms running — so neither waits on the other.
  const [estimatedBills, contractUsages] = await Promise.all([
    getEstimatedBills({ billedTeams, runningMonth, rates }),
    getContractUsages(billedTeams, rates),
  ]);

  // What the running month is heading for, rather than what it has billed: the
  // bills its cycles have not raised yet, and the contracts carried to the end
  // of the month instead of stopped at today.
  const runningSplit = monthlySplits[runningIndex];
  const runningOverage = overageSplits[runningIndex];
  invariant(
    runningSplit && runningOverage,
    "the running month has splits of its own",
  );
  const estimated = estimatedBills.reduce((sum, bill) => sum + bill.revenue, 0);
  const projectedMonthly = runningSplit.revenue + estimated;
  const projectedGithub = getMarketplaceMonthRevenue(
    marketplaceSubscriptions,
    runningMonth,
    runningMonth,
    rates,
  );

  // A team counts once a month, and only when what it was billed is not
  // nothing: a usage month under the quota, or a bill credited in full.
  const countTeams = (byCustomer: Map<string, number>) =>
    [...byCustomer.values()].filter((amount) => !isZero(amount)).length;

  const months = reported.map((start, index) => {
    const monthly = monthlySplits[index];
    const yearly = yearlySplits[index];
    const annualOverage = overageSplits[index];
    const monthlyCustomers = monthlyByCustomer[index];
    const overageCustomers = overageByCustomer[index];
    const customers = yearlyCustomers[index];
    const bound = monthBounds[index];
    invariant(
      monthly &&
        yearly &&
        annualOverage &&
        monthlyCustomers &&
        overageCustomers &&
        customers &&
        bound,
      "every month reported has totals",
    );
    monthly.teamsCount = countTeams(monthlyCustomers);
    annualOverage.teamsCount = countTeams(overageCustomers);
    yearly.teamsCount = customers.size;
    const githubPlans = getMarketplaceMonthRevenue(
      marketplaceSubscriptions,
      bound,
      // As much of the month as has gone by, so the running month's marketplace
      // band is as partial as the ones beside it.
      amortizeBounds[index] ?? bound,
      rates,
    );
    return {
      month: start,
      // Every band: the card states one figure, and a reader adding the bands
      // under it has to arrive at it.
      revenue:
        monthly.revenue +
        yearly.revenue +
        annualOverage.revenue +
        githubPlans.revenue,
      monthlyPlans: monthly,
      yearlyPlans: yearly,
      annualOverage,
      githubPlans,
    };
  });

  return {
    months,
    yearlyContracts: buildYearlyContracts({
      yearlyReads,
      teamCustomers,
      billedTeams,
      contractUsages,
      runningMonth,
    }),
    projection: {
      revenue:
        projectedMonthly +
        projectedYearly.revenue +
        runningOverage.revenue +
        projectedGithub.revenue,
      monthlyPlans: projectedMonthly,
      yearlyPlans: projectedYearly.revenue,
      annualOverage: runningOverage.revenue,
      githubPlans: projectedGithub.revenue,
      estimated,
    },
    fixedEurPerUsd: EUR_PER_USD,
  };
}

/**
 * The contracts as the table lists them: the ones paying for any part of the
 * running month, plus the teams billed yearly whose contract could not be
 * found at all — an anomaly the figures would otherwise hide, since a contract
 * nobody can find simply contributes nothing.
 *
 * Each one is the invoices of its term: the year's plan, and whatever was sold
 * on top of it since, which counts over the same year.
 */
function buildYearlyContracts(options: {
  yearlyReads: YearlyRead[];
  teamCustomers: Map<string, TeamCustomer>;
  billedTeams: BilledTeam[];
  contractUsages: Map<string, StaffContractUsage>;
  runningMonth: { start: number; end: number };
}): StaffYearlyContract[] {
  const {
    yearlyReads,
    teamCustomers,
    billedTeams,
    contractUsages,
    runningMonth,
  } = options;
  const reported = yearlyReads.filter(
    (read) =>
      read.coverage.start < runningMonth.end &&
      read.coverage.end > runningMonth.start,
  );

  const rows: StaffYearlyContract[] = [];
  for (const [customerId, reads] of Map.groupBy(
    reported,
    (read) => read.invoice.stripeCustomerId,
  )) {
    const team = teamCustomers.get(customerId);
    if (!team) {
      continue;
    }

    // One invoice can carry several contract lines: the plan and an upsell
    // raised with it.
    const invoices = [
      ...Map.groupBy(reads, (read) => read.invoice.stripeInvoiceId).values(),
    ]
      .map((invoiceReads) => {
        const [read] = invoiceReads;
        invariant(read, "a group holds at least one read");
        return {
          amount: invoiceReads.reduce((sum, each) => sum + each.amount, 0),
          currency: read.invoice.currency,
          invoicedAt: new Date(read.invoice.finalizedAt),
          coveredFrom: new Date(
            Math.min(...invoiceReads.map((each) => each.coverage.start)),
          ),
          coveredUntil: new Date(
            Math.max(...invoiceReads.map((each) => each.coverage.end)),
          ),
          awaitingPayment: read.invoice.status === "open",
        };
      })
      .sort((a, b) => b.invoicedAt.getTime() - a.invoicedAt.getTime());

    rows.push({
      slug: team.slug,
      name: team.name,
      stripeCustomerId: customerId,
      amount: reads.reduce((sum, read) => sum + read.euros.euros, 0),
      monthlyRevenue: reads.reduce((sum, read) => {
        const months = getCoveredMonths(read.coverage);
        return months > 0 ? sum + read.euros.euros / months : sum;
      }, 0),
      invoices,
      // Any of them, not all: the unpaid renewal beside a settled upsell is
      // exactly the one whose collection is worth watching.
      awaitingPayment: invoices.some((invoice) => invoice.awaitingPayment),
      usage: contractUsages.get(customerId) ?? null,
    });
  }

  // A team Argos bills yearly whose contract no invoice accounts for: listed
  // with nothing, because that is what it contributes, and because the reason
  // is always in Stripe rather than here.
  const accounted = new Set(rows.map((row) => row.stripeCustomerId));
  for (const team of billedTeams) {
    if (team.interval !== "year" || accounted.has(team.stripeCustomerId)) {
      continue;
    }
    rows.push({
      slug: team.slug,
      name: team.name,
      stripeCustomerId: team.stripeCustomerId,
      amount: null,
      monthlyRevenue: 0,
      invoices: [],
      awaitingPayment: false,
      // Reported all the same: the contract nobody can find is exactly the row
      // whose usage says what it should have been worth.
      usage: contractUsages.get(team.stripeCustomerId) ?? null,
    });
  }

  // Largest first, the contracts nothing accounts for last: the list reads as
  // the figures' makeup, and an anomaly is what to end on.
  return rows.sort((a, b) => {
    if (a.amount === null) {
      return b.amount === null ? 0 : 1;
    }
    if (b.amount === null) {
      return -1;
    }
    return b.amount - a.amount;
  });
}
