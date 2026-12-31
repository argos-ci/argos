import type { Job } from "@/job-core";

import { Account, Subscription } from "../models";

/** Accounts read per page when enqueueing a job for each. */
const ACCOUNT_BATCH_SIZE = 100;

/**
 * A page of the teams on a running usage-based Stripe plan, in id order after
 * `after`.
 */
async function getUsageBasedTeamAccountIds(
  after: string | null,
): Promise<string[]> {
  const query = Account.query()
    .select("accounts.id")
    .whereNotNull("accounts.teamId")
    .whereNull("accounts.forcedPlanId")
    .whereExists(
      Subscription.query()
        .joinRelated("plan")
        .whereColumn("subscriptions.accountId", "accounts.id")
        .where("subscriptions.provider", "stripe")
        .whereIn("subscriptions.status", ["active", "past_due"])
        .whereRaw("?? < now()", "subscriptions.startDate")
        .where((query) =>
          query
            .whereNull("subscriptions.endDate")
            .orWhereRaw("?? >= now()", "subscriptions.endDate"),
        )
        .where("plan.usageBased", true),
    )
    .orderBy("accounts.id")
    .limit(ACCOUNT_BATCH_SIZE);
  if (after !== null) {
    query.where("accounts.id", ">", after);
  }
  const accounts = await query;
  return accounts.map((account) => account.id);
}

/**
 * Push `job` once for the account of every team on a running usage-based
 * Stripe plan, a page at a time. Each account is its own job, so a large or
 * failing one does not hold the others back, and the work spreads across
 * workers.
 */
export async function pushForUsageBasedTeams(job: Job<string>): Promise<void> {
  let after: string | null = null;
  for (;;) {
    const accountIds = await getUsageBasedTeamAccountIds(after);
    const last = accountIds.at(-1);
    if (last === undefined) {
      return;
    }
    await job.push(...accountIds);
    if (accountIds.length < ACCOUNT_BATCH_SIZE) {
      return;
    }
    after = last;
  }
}
