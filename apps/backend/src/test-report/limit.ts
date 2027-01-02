import { assertNever } from "@argos/util/assertNever";

import { Plan, type Account } from "@/database/models";
import { checkIsBlockedBySpendLimit } from "@/database/services/spend-limit";

/**
 * What stops Argos from balancing the tests of an account: the runner then
 * splits them between its shards itself, and CI keeps passing.
 */
export const TEST_BALANCING_LIMITS = [
  /** The spend limit that pauses its builds. */
  "spend_limit",
  /** The test minutes its plan includes, past which nothing is sold. */
  "included_test_minutes",
] as const;

export type TestBalancingLimit = (typeof TEST_BALANCING_LIMITS)[number];

/**
 * The test minutes used and included on the plan that stops at them, Hobby, and
 * whether they ran out. Null on the others.
 */
export async function getCappedTestMinutes(
  account: Account,
): Promise<{ used: number; included: number; reached: boolean } | null> {
  const manager = account.$getSubscriptionManager();
  const plan = await manager.getPlan();
  if (!plan || !Plan.checkIsFreePlan(plan)) {
    return null;
  }
  const [used, included] = await Promise.all([
    manager.getCurrentPeriodTestMinutes(),
    manager.getIncludedTestMinutes(),
  ]);
  return included === null
    ? null
    : { used, included, reached: used >= included };
}

/**
 * The limit an account has reached, if any. An account that isn't charged for
 * test minutes, such as an Enterprise one without a price for them, is only
 * limited on Hobby.
 */
export async function getTestBalancingLimit(
  account: Account,
): Promise<TestBalancingLimit | null> {
  const isCharged = await account
    .$getSubscriptionManager()
    .checkIsChargedForTestMinutes();
  if (isCharged) {
    return (await checkIsBlockedBySpendLimit(account)) ? "spend_limit" : null;
  }
  const capped = await getCappedTestMinutes(account);
  return capped?.reached ? "included_test_minutes" : null;
}

/**
 * What the CI logs of a limited run say. In the past tense: a commit keeps the
 * answer it got first, so a job run again reads it once the limit is raised.
 */
export function getTestBalancingLimitMessage(
  limitedBy: TestBalancingLimit,
): string {
  switch (limitedBy) {
    case "spend_limit":
      return "your team had reached its spend limit when the tests of this commit first ran. An owner or billing member can raise or remove it in the team's billing settings: Argos then balances the next commits.";
    case "included_test_minutes":
      return "your account had used the test minutes its Hobby plan includes for the month when the tests of this commit first ran. Argos balances new commits again next month, or on a Pro team.";
    default:
      assertNever(limitedBy);
  }
}
