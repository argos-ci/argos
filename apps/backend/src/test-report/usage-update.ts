import { updateAccountUsage } from "@/account/update-usage";
import { Account, Project } from "@/database/models";
import { sendTestMinutesAlert } from "@/database/services/test-minutes-alert";
import { redisLock } from "@/util/redis";

/**
 * Act on the test minutes a run of the project added to its account.
 *
 * Coalesced: the suites of a commit finish together, and the usage is a total,
 * so one update covers those that ask while another runs.
 */
export async function applyTestMinutesUsage(projectId: string): Promise<void> {
  // A deleted project's minutes still count, as its screenshots do.
  const project = await Project.query().findById(projectId).select("accountId");
  // Purged since.
  if (!project) {
    return;
  }
  const { accountId } = project;
  await redisLock.coalesce(
    ["testMinutesUsage", accountId],
    async () => {
      // Read again on each pass: its subscription manager keeps what it counted.
      const account = await Account.query().findById(accountId);
      if (!account || account.deletedAt) {
        return;
      }
      await sendTestMinutesAlert(account);
      const manager = account.$getSubscriptionManager();
      if (await manager.checkIsChargedForTestMinutes()) {
        await updateAccountUsage(account);
      }
    },
    { timeout: 60_000 },
  );
}
