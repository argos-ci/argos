import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import type { AutomationActionRun, AutomationRun } from "@/database/models";

import { checkIsActivitySummaryEmpty } from "./summary";

export const AUTOMATION_ACTION_RUN_STATUSES = [
  "pending",
  "progress",
  "success",
  "failed",
  "error",
  "aborted",
] as const;

export type AutomationActionRunStatus =
  (typeof AUTOMATION_ACTION_RUN_STATUSES)[number];

export const AUTOMATION_RUN_STATUSES = [
  "running",
  "waiting",
  "success",
  "failed",
  "cancelled",
  "skipped",
] as const;

export type AutomationRunStatus = (typeof AUTOMATION_RUN_STATUSES)[number];

export function getAutomationActionRunStatus(
  actionRun: AutomationActionRun,
): AutomationActionRunStatus {
  switch (actionRun.jobStatus) {
    case "complete":
      invariant(
        actionRun.conclusion,
        "A completed automation action run has no conclusion",
      );
      return actionRun.conclusion === "success" ? "success" : "failed";
    case "pending":
    case "progress":
    case "error":
    case "aborted":
      return actionRun.jobStatus;
    default:
      assertNever(actionRun.jobStatus);
  }
}

/**
 * A run's actions say how it went; a wait says it isn't over, or ended early,
 * and a scheduled run with no activity sent nothing. A failed action outweighs
 * them all.
 */
export function getAutomationRunStatus(
  automationRun: AutomationRun,
  actionRuns: AutomationActionRun[],
): AutomationRunStatus {
  const statuses = actionRuns.map(getAutomationActionRunStatus);

  if (
    statuses.some((status) => status === "pending" || status === "progress")
  ) {
    return "running";
  }
  if (!statuses.every((status) => status === "success")) {
    return "failed";
  }
  if (automationRun.waitUntil) {
    return "waiting";
  }
  if (automationRun.cancelReason) {
    return "cancelled";
  }
  if (
    automationRun.summary &&
    checkIsActivitySummaryEmpty(automationRun.summary)
  ) {
    return "skipped";
  }
  return "success";
}
