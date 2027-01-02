import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import { Account, Plan } from "../models";

export const SpendLimitThresholdSchema = z.union([
  z.literal(50),
  z.literal(75),
  z.literal(100),
]);

type SpendLimitThreshold = z.infer<typeof SpendLimitThresholdSchema>;

/**
 * The spend limit a new team starts with, in its subscription's currency:
 * past it, builds are paused until the period resets. Overage is charged only
 * once a period closes, so without it nothing bounds what a card owes. The
 * team can raise, lower or remove it from Spend Management.
 */
export const DEFAULT_SPEND_LIMIT = 5000;

/**
 * Whether a spend limit is the one a Pro team starts with. Emails and errors
 * then call it the Pro plan's default, so a team that never set it knows
 * where it comes from; the phrasing stays true for a team that typed the same
 * amount itself.
 */
export function checkIsDefaultSpendLimit(input: {
  spendLimit: number | null;
  plan: Plan | null | undefined;
}): boolean {
  return (
    input.spendLimit === DEFAULT_SPEND_LIMIT &&
    Boolean(input.plan && Plan.checkIsProPlan(input.plan))
  );
}

/**
 * Spend limit thresholds in percentage.
 */
const SPEND_LIMIT_THRESHOLDS = [50, 75, 100] satisfies SpendLimitThreshold[];

/**
 * Get the spend limit threshold that has been reached for the first time.
 */
export async function getSpendLimitThreshold(input: {
  account: Account;
  /**
   * Take in account the previous usage to compare with the current usage.
   * Used to be sure that the threshold has been reached for the first time.
   * Not needed when it's trigerred by an action.
   */
  comparePreviousUsage: boolean;
}): Promise<SpendLimitThreshold | null> {
  const { account, comparePreviousUsage } = input;
  const manager = account.$getSubscriptionManager();

  if (account.meteredSpendLimitByPeriod === null) {
    return null;
  }

  const [currentCost, previousUsageCost] = await Promise.all([
    manager.getAdditionalUsageCost(),
    comparePreviousUsage
      ? manager.getAdditionalUsageCost({ to: "previousUsage" })
      : null,
  ]);

  const spendLimit = account.meteredSpendLimitByPeriod;
  return SPEND_LIMIT_THRESHOLDS.reduce<null | SpendLimitThreshold>(
    (acc, threshold) => {
      const limitAtThreshold = spendLimit * (threshold / 100);
      if (
        // The highest threshold is reached.
        (acc === null || acc < threshold) &&
        (previousUsageCost === null || previousUsageCost <= limitAtThreshold) &&
        currentCost > limitAtThreshold
      ) {
        return threshold;
      }
      return acc;
    },
    null,
  );
}

/**
 * Check if the account is blocked because the spend limit has been reached,
 * counting what its open builds hold like the capacity check does.
 */
export async function checkIsBlockedBySpendLimit(
  account: Account,
): Promise<boolean> {
  const manager = account.$getSubscriptionManager();

  if (
    account.meteredSpendLimitByPeriod === null ||
    !account.blockWhenSpendLimitIsReached
  ) {
    return false;
  }

  const projectedCost = await manager.getProjectedAdditionalUsageCost();
  return projectedCost > account.meteredSpendLimitByPeriod;
}

type AccountWithSpendLimit = Account & { meteredSpendLimitByPeriod: number };

export function checkHasSpendLimit(
  account: Account,
): account is AccountWithSpendLimit {
  return account.meteredSpendLimitByPeriod !== null;
}

/**
 * What the spend limit email needs to say how much the limit is and, once it
 * pauses builds, when they resume.
 */
export async function getSpendLimitAlertData(input: {
  account: AccountWithSpendLimit;
  threshold: SpendLimitThreshold;
}) {
  const { account, threshold } = input;
  const manager = account.$getSubscriptionManager();
  const [subscription, periodEnd, countsTestMinutes] = await Promise.all([
    manager.getActiveSubscription(),
    manager.getCurrentPeriodEndDate(),
    manager.checkIsChargedForTestMinutes(),
  ]);
  invariant(
    subscription?.currency,
    "A spend limit was reached on a subscription without a currency",
  );
  return {
    accountName: account.name,
    accountSlug: account.slug,
    blockWhenSpendLimitIsReached: account.blockWhenSpendLimitIsReached,
    threshold,
    countsTestMinutes,
    spendLimit: account.meteredSpendLimitByPeriod,
    isDefaultSpendLimit: checkIsDefaultSpendLimit({
      spendLimit: account.meteredSpendLimitByPeriod,
      plan: subscription.plan,
    }),
    currency: subscription.currency,
    periodEndDate: periodEnd.toISOString(),
  };
}

/**
 * What a build or upload rejected by the spend limit answers. It ends up in
 * CI logs, read by developers who may not know the team has a limit.
 */
export async function getSpendLimitRejectionMessage(input: {
  action: "Build" | "Upload";
  account: AccountWithSpendLimit;
}): Promise<string> {
  const { action, account } = input;
  const subscription = await account
    .$getSubscriptionManager()
    .getActiveSubscription();
  invariant(
    subscription?.currency,
    "A spend limit was reached on a subscription without a currency",
  );
  const spendLimit = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: subscription.currency,
    maximumFractionDigits: 0,
  }).format(account.meteredSpendLimitByPeriod);
  const isDefault = checkIsDefaultSpendLimit({
    spendLimit: account.meteredSpendLimitByPeriod,
    plan: subscription.plan,
  });
  return `${action} rejected: your team has reached its spend limit of ${spendLimit}${isDefault ? ", the default for the Pro plan," : ""} for this billing period. An owner or billing member can raise or remove it in the team's billing settings.`;
}
