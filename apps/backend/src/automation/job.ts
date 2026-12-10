import { AutomationActionRun } from "@/database/models";
import { createModelJob } from "@/job-core";
import { checkIsRetryable, HTTPError } from "@/util/error";

import { processAutomationAction } from "./actions";
import { AutomationActionSchema } from "./actions/schema";
import { AutomationActionFailureError } from "./automationActionError";

/**
 * Why an action failed, as its run shows it, or null for an error to retry. A
 * service refusing the message for good (a deleted Discord webhook, an expired
 * Teams workflow) is the author's to fix, like the action's own failures.
 */
function getFailureReason(error: unknown): string | null {
  if (error instanceof AutomationActionFailureError) {
    return error.message;
  }
  if (
    error instanceof HTTPError &&
    error.statusCode < 500 &&
    !checkIsRetryable(error)
  ) {
    return error.message;
  }
  return null;
}

export async function processAutomationActionRun(
  automationActionRun: AutomationActionRun,
): Promise<void> {
  const action = AutomationActionSchema.parse({
    action: automationActionRun.action,
    actionPayload: automationActionRun.actionPayload,
  });
  // Process the action and update the conclusion status
  try {
    await AutomationActionRun.query().findById(automationActionRun.id).patch({
      processedAt: new Date().toISOString(),
    });
    await processAutomationAction({
      action,
      ctx: { automationActionRun },
    });
    await AutomationActionRun.query().findById(automationActionRun.id).patch({
      jobStatus: "complete",
      completedAt: new Date().toISOString(),
      conclusion: "success",
    });
  } catch (error) {
    const failureReason = getFailureReason(error);
    if (failureReason) {
      await AutomationActionRun.query().findById(automationActionRun.id).patch({
        jobStatus: "complete",
        completedAt: new Date().toISOString(),
        conclusion: "failed",
        failureReason,
      });
      return;
    }

    throw error;
  }
}

export const job = createModelJob(
  "AutomationActionRun",
  AutomationActionRun,
  processAutomationActionRun,
);

/** Run the action runs a transaction recorded, once it commits. */
export async function pushAutomationActionRuns(
  actionRuns: AutomationActionRun[],
): Promise<void> {
  if (actionRuns.length > 0) {
    await job.push(...actionRuns.map((actionRun) => actionRun.id));
  }
}
