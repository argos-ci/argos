import { AutomationRun } from "@/database/models";
import { redisPubSub } from "@/util/redis";

function getRunsChannel(automationRuleId: string): string {
  return `automation-rule-runs:${automationRuleId}`;
}

/**
 * Publish that a rule's runs changed: one started, or one of their actions
 * settled. Only the id travels through Redis: subscribers re-read the rule.
 */
export async function publishAutomationRunsChanged(
  automationRuleId: string,
): Promise<void> {
  await redisPubSub.publish(getRunsChannel(automationRuleId), {
    automationRuleId,
  });
}

/** Publish that the runs of an action run's rule changed. */
export async function publishActionRunSettled(
  automationActionRunId: string,
): Promise<void> {
  const run = await AutomationRun.query()
    .select("automation_runs.automationRuleId")
    .join(
      "automation_action_runs",
      "automation_action_runs.automationRunId",
      "automation_runs.id",
    )
    .where("automation_action_runs.id", automationActionRunId)
    .first();
  if (run) {
    await publishAutomationRunsChanged(run.automationRuleId);
  }
}

/**
 * Emit as soon as the subscription is live, then on every change of the
 * rule's runs, until closed. The first emission covers a change published
 * before Redis registered the subscriber.
 */
export function watchAutomationRuns(
  automationRuleId: string,
): AsyncIterableIterator<unknown> {
  return redisPubSub.subscribe(getRunsChannel(automationRuleId), {
    initial: { automationRuleId },
  });
}
