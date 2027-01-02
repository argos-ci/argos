import { PLAN_LIMIT_WARNING_RATIO } from "@argos/schemas/plan-limit";

import { transaction } from "@/database";
import { createNotificationWorkflow } from "@/notification";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { getCappedTestMinutes } from "@/test-report/limit";

import { Account } from "../models";

/**
 * Test minutes alerts, in the order they are sent within a period: an account
 * is about to use the ones its plan includes, then Argos stops balancing.
 */
export type TestMinutesAlertLevel = "warning" | "reached";

/**
 * Tell a Hobby account that it is about to use the test minutes its plan
 * includes, or that it did and its tests are no longer balanced. Each is sent
 * once per period at most.
 */
export async function sendTestMinutesAlert(account: Account): Promise<void> {
  const capped = await getCappedTestMinutes(account);
  if (!capped || capped.used < capped.included * PLAN_LIMIT_WARNING_RATIO) {
    return;
  }
  const level: TestMinutesAlertLevel = capped.reached ? "reached" : "warning";
  const { startDate, endDate } = await account
    .$getSubscriptionManager()
    .getCurrentPeriod();

  const recipients = await account.$getUserIdsWithPermission("billing");
  if (recipients.length === 0) {
    return;
  }

  const workflow = await transaction(async (trx) => {
    // No row updated means this level was already claimed in this period.
    const claimed = await Account.query(trx)
      .patch({
        lastTestMinutesAlertLevel: level,
        lastTestMinutesAlertAt: new Date().toISOString(),
      })
      .where("id", account.id)
      .where((query) => {
        query
          .whereNull("lastTestMinutesAlertAt")
          .orWhere("lastTestMinutesAlertAt", "<", startDate.toISOString());
        if (level === "reached") {
          query.orWhere("lastTestMinutesAlertLevel", "warning");
        }
      });
    if (claimed === 0) {
      return null;
    }
    return createNotificationWorkflow(
      {
        type: "test_minutes_limit",
        data: {
          level,
          accountType: account.type,
          accountName: account.name,
          accountSlug: account.slug,
          includedTestMinutes: capped.included,
          periodEndDate: endDate.toISOString(),
        },
        recipients,
      },
      trx,
    );
  });
  if (workflow) {
    await notificationWorkflowJob.push(workflow.id);
  }
}
