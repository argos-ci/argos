import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import type { Account } from "@/database/models";
import {
  checkHasSpendLimit,
  checkIsBlockedBySpendLimit,
  getSpendLimitRejectionMessage,
} from "@/database/services/spend-limit";
import { sendPlanLimitAlert } from "@/notification/plan-limit";
import { endTrialToUnlockUsage } from "@/stripe";
import { boom } from "@/util/error";

/**
 * Builds and media uploads draw on the same pool of screenshots, so both go
 * through this one gate and run out together.
 */
export async function assertAccountHasCapacity(
  account: Account,
  action: "Build" | "Upload",
): Promise<void> {
  const manager = account.$getSubscriptionManager();
  const [plan, outOfCapacityReason, isBlockedBySpendLimit] = await Promise.all([
    manager.getPlan(),
    manager.checkIsOutOfCapacity(),
    checkIsBlockedBySpendLimit(account),
  ]);

  // A team that has never subscribed (or has churned) has no plan at all, and
  // team features are not free. Someone who wants the free tier uses their
  // personal account, which is what Hobby is.
  if (account.type === "team" && !plan) {
    throw boom(
      402,
      `${action} rejected: subscribe to a Pro plan to use Team features.`,
    );
  }

  void sendPlanLimitAlert(account);

  const planName = plan ? `${plan.displayName} Plan` : "Plan";
  switch (outOfCapacityReason) {
    case null: {
      break;
    }
    case "trialing": {
      // The screenshots consumed during a trial period are never billed by
      // Stripe. Once the included ones are exhausted, the trial is ended to
      // make the usage billable, which also starts a fresh billing period.
      const trialEnded = await endTrialToUnlockUsage(account);
      if (trialEnded) {
        break;
      }
      throw boom(
        402,
        `${action} rejected: you have reached the maximum screenshot capacity of your ${planName} trial. Upgrade your plan.`,
      );
    }
    case "flat-rate":
      throw boom(
        402,
        `${action} rejected: you have reached the maximum screenshot capacity included in your ${planName}. Upgrade your plan.`,
      );
    default:
      assertNever(outOfCapacityReason);
  }

  if (isBlockedBySpendLimit) {
    invariant(
      checkHasSpendLimit(account),
      "An account blocked by its spend limit without a spend limit",
    );
    throw boom(402, await getSpendLimitRejectionMessage({ action, account }));
  }
}
