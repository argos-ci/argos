import { recordAuditTrail, type AuditActor } from "@/audit-log/record";
import { sendNotification } from "@/notification";

import type { Account } from "../models/Account";
import { transaction } from "../transaction";
import {
  checkHasSpendLimit,
  getSpendLimitAlertData,
  getSpendLimitThreshold,
} from "./spend-limit";

/**
 * Change an account's spend management, and record it. Checks no permission:
 * the caller holds `billing` on the account.
 *
 * A field left `undefined` keeps its value. A limit lowered under what the
 * period already spent alerts the billing members right away.
 */
export async function updateSpendManagement(args: {
  account: Account;
  actor: AuditActor;
  /** In whole units of the subscription's currency, `null` for no limit. */
  meteredSpendLimitByPeriod?: number | null | undefined;
  blockWhenSpendLimitIsReached?: boolean | undefined;
}): Promise<Account> {
  const { account, actor } = args;
  const from = {
    amount: account.meteredSpendLimitByPeriod,
    pauseBuilds: account.blockWhenSpendLimitIsReached,
  };
  const to = {
    amount:
      args.meteredSpendLimitByPeriod === undefined
        ? from.amount
        : args.meteredSpendLimitByPeriod,
    pauseBuilds: args.blockWhenSpendLimitIsReached ?? from.pauseBuilds,
  };
  if (from.amount === to.amount && from.pauseBuilds === to.pauseBuilds) {
    return account;
  }

  const subscription = await account
    .$getSubscriptionManager()
    .getActiveSubscription();
  const previousAccount = account.$clone();
  const updatedAccount = await transaction(async (trx) => {
    const updatedAccount = await account.$query(trx).patchAndFetch({
      meteredSpendLimitByPeriod: to.amount,
      blockWhenSpendLimitIsReached: to.pauseBuilds,
    });
    await recordAuditTrail({
      trx,
      actor,
      action: "spend_limit.updated",
      accountId: account.id,
      data: { currency: subscription?.currency ?? null, from, to },
    });
    return updatedAccount;
  });

  if (to.amount !== null && to.amount !== from.amount) {
    await notifyCrossedSpendLimit({ previousAccount, updatedAccount });
  }
  return updatedAccount;
}

/**
 * Alert the billing members when the new limit is already crossed, past the
 * threshold the previous one had reached.
 */
async function notifyCrossedSpendLimit(args: {
  previousAccount: Account;
  updatedAccount: Account;
}): Promise<void> {
  const { previousAccount, updatedAccount } = args;
  const [threshold, previousThreshold] = await Promise.all([
    getSpendLimitThreshold({
      account: updatedAccount,
      comparePreviousUsage: false,
    }),
    getSpendLimitThreshold({
      account: previousAccount,
      comparePreviousUsage: false,
    }),
  ]);
  if (!threshold || !checkHasSpendLimit(updatedAccount)) {
    return;
  }
  if (previousThreshold === null || threshold > previousThreshold) {
    await sendNotification({
      type: "spend_limit",
      data: await getSpendLimitAlertData({
        account: updatedAccount,
        threshold,
      }),
      recipients: await updatedAccount.$getUserIdsWithPermission("billing"),
    });
  }
}
