import { transaction } from "@/database";
import { Subscription } from "@/database/models";
import type { Account } from "@/database/models";
import {
  notifyGithubPlanChange,
  notifySubscriptionStatusUpdate,
} from "@/database/services/subscription";

import { getGithubPlan, getRunningGithubSubscription } from "./eventHelpers";

export async function updateSubscription(
  payload: {
    effective_date?: string;
    marketplace_purchase: {
      plan?: { id: number };
      free_trial_ends_on: string | null;
    };
  },
  account: Account,
) {
  // Only a Marketplace subscription is replaced: a Stripe one running next to
  // it is not GitHub's to end.
  const [plan, activeSubscription] = await Promise.all([
    getGithubPlan(payload),
    getRunningGithubSubscription(account),
  ]);
  const effectiveDate = payload.effective_date || new Date().toISOString();

  if (!activeSubscription) {
    const subscriptionData = {
      accountId: account.id,
      planId: plan.id,
      startDate: effectiveDate,
      provider: "github" as const,
      trialEndDate: payload.marketplace_purchase.free_trial_ends_on,
      paymentMethodFilled: true,
      status: "active" as const,
    };
    await Promise.all([
      Subscription.query().insert(subscriptionData),
      notifySubscriptionStatusUpdate({
        provider: "github",
        status: subscriptionData.status,
        account,
      }),
    ]);
    return;
  }

  const { plan: activePlan } = await activeSubscription.$fetchGraph("plan");

  if (activePlan.githubPlanId === payload.marketplace_purchase.plan?.id) {
    return;
  }

  const subscriptionData = {
    accountId: account.id,
    planId: plan.id,
    startDate: effectiveDate,
    provider: "github" as const,
    status: "active" as const,
    paymentMethodFilled: true,
  };
  // The replaced subscription is over, not canceled by the team: it takes the
  // status of an ended one and keeps `canceledAt` empty. One replaced at a
  // later date runs until then, so it keeps its status.
  const replaced = new Date(effectiveDate) <= new Date();
  await Promise.all([
    transaction(async (trx) => {
      await Promise.all([
        Subscription.query(trx)
          .patch({
            endDate: effectiveDate,
            ...(replaced ? { status: "canceled" as const } : null),
          })
          .findById(activeSubscription.id),
        Subscription.query(trx).insert(subscriptionData),
      ]);
    }),
    notifyGithubPlanChange({
      account,
      previousPlanName: activePlan.displayName,
      planName: plan.displayName,
    }),
  ]);
}
