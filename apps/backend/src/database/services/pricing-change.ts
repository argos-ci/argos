import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { sendEmailTemplate } from "@/email/send-email-template";
import {
  PREVIOUS_SCREENSHOT_PRICE,
  SCREENSHOT_PRICE,
  type PricingChangeData,
} from "@/email/templates/pricing_change";
import {
  ARGOS_STORYBOOK_SDK_NAME,
  ATTACHED_ARIA_SNAPSHOT_EXTENSION,
  ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION,
  STORYBOOK_AUTOMATION_LIBRARIES,
} from "@/util/argos-sdk";

import {
  Plan,
  RUNNING_SUBSCRIPTION_STATUSES,
  Subscription,
  Team,
  TeamOutreach,
  User,
} from "../models";
import { bucketBilledAt } from "../models/ScreenshotBucket";
import { computeAdditionalScreenshots } from "./additional-screenshots";
import {
  getIncludedScreenshots,
  getScreenshotTotals,
  type ScreenshotTotals,
} from "./period-usage";
import { markTeamOutreach } from "./team-outreach";

/**
 * Just before the change reached production: attached ARIA snapshots stopped
 * counting in the builds finished after 14:24 UTC (argos#3020), and the
 * self-serve subscriptions moved to the new price at 16:45 UTC (ARG-589).
 * Periods are read as they stood then, so the last closed one was billed
 * entirely the old way.
 */
const PRICING_CHANGED_AT = new Date("2026-12-18T14:00:00.000Z");

/**
 * Converting a trial opens a period at the instant it ends, and Argos rebuilds
 * that boundary from the anniversary a few seconds off. See
 * `PERIOD_BOUNDARY_TOLERANCE` in `period-usage.ts`.
 */
const PERIOD_BOUNDARY_TOLERANCE = 60 * 60 * 1000;

type Period = { from: Date; to: Date };

type Recipient = { id: string; name: string | null; email: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type AudienceSubscription = Awaited<
  ReturnType<typeof getRunningTeamSubscriptions>
>[number];

export type PricingChangeTeam = {
  subscription: AudienceSubscription;
  teamId: string;
  recipients: Recipient[];
  data: DistributiveOmit<PricingChangeData, "userName">;
};

export type SkippedTeam = {
  subscription: AudienceSubscription;
  reason: string;
};

/**
 * The subscription each team account is billed on, picked as
 * `Account.getActiveSubscription` picks it. A granted plan is billed nothing,
 * so its team is left out.
 */
async function getRunningTeamSubscriptions(teamSlugs: string[] | null) {
  const query = Subscription.query()
    .select("subscriptions.*")
    .withGraphFetched("[plan, account]")
    .joinRelated("[plan, account]")
    .whereNotNull("account.teamId")
    .whereNull("account.forcedPlanId")
    .whereRaw("?? < now()", "subscriptions.startDate")
    .whereIn("subscriptions.status", RUNNING_SUBSCRIPTION_STATUSES)
    .where((query) =>
      query
        .whereNull("subscriptions.endDate")
        .orWhereRaw("?? >= now()", "subscriptions.endDate"),
    )
    .distinctOn("subscriptions.accountId")
    .orderBy("subscriptions.accountId")
    .orderBy("plan.includedScreenshots", "DESC");
  if (teamSlugs) {
    query.whereIn("account.slug", teamSlugs);
  }
  return query;
}

function isPrice(value: number, price: number) {
  return Math.abs(value - price) < 1e-9;
}

/**
 * Which email the team gets, or why it gets none. A negotiated contract
 * keeps its prices and hears nothing.
 */
function classify(
  subscription: AudienceSubscription,
): { kind: "price" | "aria" } | { reason: string } {
  const { plan } = subscription;
  if (Plan.checkIsEnterprisePlan(plan)) {
    return { reason: "Enterprise plan" };
  }
  if (new Date(subscription.createdAt) >= PRICING_CHANGED_AT) {
    return { reason: "subscribed after the change" };
  }
  const price = subscription.additionalScreenshotPrice;
  if (subscription.provider === "stripe" && plan.usageBased && price !== null) {
    if (isPrice(price, PREVIOUS_SCREENSHOT_PRICE)) {
      return { reason: "still on the old price, move it first" };
    }
    if (!isPrice(price, SCREENSHOT_PRICE)) {
      return { reason: `negotiated price (${price})` };
    }
    return { kind: "price" };
  }
  return { kind: "aria" };
}

/** The last billing period that closed before the change. */
function getLastPeriod(subscription: AudienceSubscription): Period {
  const [to, from] = subscription.getPeriodStarts(
    PRICING_CHANGED_AT,
    subscription.plan.interval,
    2,
  );
  invariant(from && to, "Two period starts were asked for");
  return { from, to };
}

/** Whether Stripe billed the whole period: no trial in it, subscribed before. */
function checkIsBilledThroughout(
  subscription: AudienceSubscription,
  period: Period,
) {
  const billedFrom = period.from.getTime() + PERIOD_BOUNDARY_TOLERANCE;
  return (
    new Date(subscription.createdAt).getTime() <= billedFrom &&
    (!subscription.trialEndDate ||
      new Date(subscription.trialEndDate).getTime() <= billedFrom)
  );
}

/**
 * The ARIA snapshots attached to a screenshot in an account's buckets billed
 * over the period: the ones `checkIsAttachedAriaSnapshot` frees, matched as
 * the bucket count of `finalizeBuild` matches them.
 *
 * One account at a time, so each query reads one team's buckets through
 * `screenshot_buckets_projectid_billedat_index` and the production database
 * never holds a scan of every team's month.
 */
async function countAttachedAriaSnapshots(input: {
  accountId: string;
  period: Period;
}): Promise<ScreenshotTotals> {
  const { accountId, period } = input;
  const result = await knex.raw<{
    rows: { all: number; storybook: number }[];
  }>(
    `
    select
      count(*)::int as "all",
      count(*) filter (
        where s.metadata->'sdk'->>'name' = ?
          or s.metadata->'automationLibrary'->>'name' = any(?::text[])
      )::int as "storybook"
    from projects p
    join screenshot_buckets sb on sb."projectId" = p.id
      and ${bucketBilledAt("sb")} >= ?
      and ${bucketBilledAt("sb")} < ?
    join screenshots s on s."screenshotBucketId" = sb.id
    where p."accountId" = ?
      and s."parentName" like ?
      and s.name = left(s."parentName", ?) || ?
      and exists (
        select 1 from screenshots parent
        where parent."screenshotBucketId" = sb.id
          and parent.name = s."parentName"
      )
      and exists (
        select 1 from files f
        where f.id = s."fileId" and f."contentType" not like 'image/%'
      )
    `,
    [
      ARGOS_STORYBOOK_SDK_NAME,
      STORYBOOK_AUTOMATION_LIBRARIES,
      period.from.toISOString(),
      period.to.toISOString(),
      accountId,
      `%${ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION}`,
      -ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION.length,
      ATTACHED_ARIA_SNAPSHOT_EXTENSION,
    ],
  );
  const [row] = result.rows;
  invariant(row, "An aggregate without group by yields one row");
  return row;
}

function getOverageCost(
  totals: ScreenshotTotals,
  included: number,
  prices: { neutral: number; storybook: number },
) {
  const storybook = Math.max(totals.storybook, 0);
  const additional = computeAdditionalScreenshots({
    neutral: Math.max(totals.all - storybook, 0),
    storybook,
    included,
  });
  return (
    additional.neutral * prices.neutral +
    additional.storybook * prices.storybook
  );
}

/**
 * What the period would have cost less with both changes: the attached ARIA
 * snapshots left out, and the extra screenshots at the new price. Storybook
 * screenshots keep their price, or follow the neutral one without one.
 * Rounded down, so the email never promises more than the team saved.
 */
function getSavings(input: {
  subscription: AudienceSubscription;
  totals: ScreenshotTotals;
  attachedAria: ScreenshotTotals;
}) {
  const { subscription, totals, attachedAria } = input;
  const included = getIncludedScreenshots(subscription, subscription.plan);
  const storybookPrice = subscription.additionalStorybookScreenshotPrice;
  const before = getOverageCost(totals, included, {
    neutral: PREVIOUS_SCREENSHOT_PRICE,
    storybook: storybookPrice ?? PREVIOUS_SCREENSHOT_PRICE,
  });
  const after = getOverageCost(
    {
      all: totals.all - attachedAria.all,
      storybook: totals.storybook - attachedAria.storybook,
    },
    included,
    {
      neutral: SCREENSHOT_PRICE,
      storybook: storybookPrice ?? SCREENSHOT_PRICE,
    },
  );
  return Math.max(Math.floor(before - after), 0);
}

/** The users with the billing permission on the team who have an email. */
async function getRecipients(teamId: string): Promise<Recipient[]> {
  const userIds = await Team.getUserIdsWithPermission(teamId, "billing");
  if (userIds.length === 0) {
    return [];
  }
  const users = await User.query()
    .findByIds(userIds)
    .whereNotNull("email")
    .withGraphFetched("account");
  return users.flatMap((user) =>
    user.email
      ? [
          {
            id: user.id,
            // The first name, as notification emails greet.
            name: user.account.name?.split(" ")[0] || null,
            email: user.email,
          },
        ]
      : [],
  );
}

/**
 * The teams to email about the new prices, each with the email it gets, and
 * the teams left out with the reason. A team already emailed is left out
 * without a word, so a second run sends only what the first one missed.
 */
export async function getPricingChangeAudience(
  options: {
    /** Only these teams, by account slug. */
    teamSlugs?: string[] | null;
    /** Called before each team's queries, to report progress. */
    onProgress?: (index: number, total: number) => void;
  } = {},
): Promise<{ teams: PricingChangeTeam[]; skipped: SkippedTeam[] }> {
  const subscriptions = await getRunningTeamSubscriptions(
    options.teamSlugs ?? null,
  );
  const teamIdOf = (subscription: AudienceSubscription) => {
    const { teamId } = subscription.account;
    invariant(teamId, "Only team accounts are selected");
    return teamId;
  };

  const emailed = new Set(
    (
      await TeamOutreach.query()
        .select("teamId")
        .where("type", "pricing_change")
        .whereIn("teamId", subscriptions.map(teamIdOf))
    ).map((outreach) => outreach.teamId),
  );

  const skipped: SkippedTeam[] = [];
  const candidates: {
    subscription: AudienceSubscription;
    kind: "price" | "aria";
    period: Period;
  }[] = [];
  for (const subscription of subscriptions) {
    if (emailed.has(teamIdOf(subscription))) {
      continue;
    }
    const decision = classify(subscription);
    if ("reason" in decision) {
      skipped.push({ subscription, reason: decision.reason });
      continue;
    }
    candidates.push({
      subscription,
      kind: decision.kind,
      period: getLastPeriod(subscription),
    });
  }

  // Only a period Stripe billed throughout can be priced both ways.
  const priced = candidates.filter(
    (candidate) =>
      candidate.kind === "price" &&
      checkIsBilledThroughout(candidate.subscription, candidate.period),
  );
  // Its `VALUES` list cannot be empty.
  const totalsByAccountId =
    priced.length > 0
      ? await getScreenshotTotals(
          priced.map(({ subscription, period }) => ({
            accountId: subscription.accountId,
            index: 0,
            ...period,
          })),
        )
      : new Map<string, Map<number, ScreenshotTotals>>();

  const teams: PricingChangeTeam[] = [];
  for (const [index, candidate] of candidates.entries()) {
    options.onProgress?.(index, candidates.length);
    const { subscription, kind, period } = candidate;
    const { account } = subscription;
    const team = { name: account.name, slug: account.slug };
    const attachedAria = await countAttachedAriaSnapshots({
      accountId: account.id,
      period,
    });

    let data: PricingChangeTeam["data"];
    if (kind === "price") {
      invariant(
        subscription.currency,
        `Subscription ${subscription.id} is billed without a currency`,
      );
      const totals = priced.includes(candidate)
        ? totalsByAccountId.get(account.id)?.get(0)
        : undefined;
      data = {
        kind,
        team,
        currency: subscription.currency,
        storybookScreenshotPrice:
          subscription.additionalStorybookScreenshotPrice,
        lastPeriod: totals
          ? {
              ...period,
              attachedAriaSnapshots: attachedAria.all,
              savings: getSavings({ subscription, totals, attachedAria }),
            }
          : null,
      };
    } else {
      if (attachedAria.all === 0) {
        skipped.push({ subscription, reason: "no attached ARIA snapshot" });
        continue;
      }
      data = {
        kind,
        team,
        lastPeriod: { ...period, attachedAriaSnapshots: attachedAria.all },
      };
    }

    const teamId = teamIdOf(subscription);
    const recipients = await getRecipients(teamId);
    if (recipients.length === 0) {
      skipped.push({ subscription, reason: "no billing user with an email" });
      continue;
    }
    teams.push({ subscription, teamId, recipients, data });
  }

  return { teams, skipped };
}

/**
 * Email each billing user of the team, then record the team. A run stopped
 * halfway sends again only to the recipients Resend has not seen in the last
 * 24 hours: each one has an idempotency key.
 */
export async function sendPricingChangeEmail(input: {
  team: PricingChangeTeam;
  /** The staff member recorded as the author. */
  authorId: string;
}) {
  const { team, authorId } = input;
  for (const recipient of team.recipients) {
    await sendEmailTemplate({
      template: "pricing_change",
      data: { ...team.data, userName: recipient.name },
      to: [recipient.email],
      idempotencyKey: `arg-593-pricing-change-${team.teamId}-${recipient.id}`,
    });
  }
  await markTeamOutreach({
    teamId: team.teamId,
    type: "pricing_change",
    userId: authorId,
  });
}
