import type { Account } from "@/database/models";
import { claimOverageAlert } from "@/database/services/overage-alert";
import {
  checkHasSpendLimit,
  getSpendLimitAlertData,
  getSpendLimitThreshold,
} from "@/database/services/spend-limit";
import { sendNotification } from "@/notification";
import { syncStripeBillingPeriod, updateStripeUsage } from "@/stripe";
import { redisLock } from "@/util/redis";

/**
 * Update the usage in Stripe, then send the spend alert that became due: a
 * spend limit threshold when a limit is set, an overage alert otherwise.
 */
export async function updateAccountUsage(account: Account): Promise<void> {
  const manager = account.$getSubscriptionManager();
  const isUsageBased = await manager.checkIsUsageBasedPlan();

  if (!isUsageBased) {
    return;
  }

  await redisLock.acquire(["updateUsage", account.id], async () => {
    const stripeSubscription = await syncStripeBillingPeriod(account);

    const [screenshots, includedScreenshots, spendLimitThreshold] =
      await Promise.all([
        manager.getCurrentPeriodScreenshots(),
        manager.getIncludedScreenshots(),
        getSpendLimitThreshold({ account, comparePreviousUsage: true }),
      ]);

    if (stripeSubscription) {
      await updateStripeUsage({
        account,
        stripeSubscription,
        screenshots,
        includedScreenshots,
      });
    }

    if (spendLimitThreshold !== null && checkHasSpendLimit(account)) {
      await sendNotification({
        type: "spend_limit",
        data: await getSpendLimitAlertData({
          account,
          threshold: spendLimitThreshold,
        }),
        recipients: await account.$getUserIdsWithPermission("billing"),
      });
    }

    // A claim is not undone by a failed run, so it comes after the Stripe
    // update, the step that can fail and get retried.
    const overageAlert = await claimOverageAlert(account);
    if (overageAlert !== null) {
      await sendNotification({
        type: "overage_alert",
        data: {
          accountName: account.name,
          accountSlug: account.slug,
          ...overageAlert,
        },
        recipients: await account.$getUserIdsWithPermission("billing"),
      });
    }
  });
}
