import {
  getNextAutomationScheduleTime,
  getPreviousAutomationScheduleTime,
} from "@argos/schemas/automation-schedule";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";
import type { TransactionOrKnex, WithGraphModel } from "objection";

import { transaction } from "@/database";
import { AutomationRule } from "@/database/models";
import {
  insertProjectEvent,
  prepareProjectEvent,
  pushWebhookDeliveries,
} from "@/event/send";
import { chunk } from "@/util/chunk";

import type { AutomationRuleGraph } from "./graph";
import { job as automationJob } from "./job";
import { checkIsActivitySummaryEmpty, getActivitySummary } from "./summary";
import {
  createConditionFacts,
  insertAutomationRuns,
  planSteps,
  setAutomationRunsEvent,
} from "./triggerAutomation";
import type { AutomationMessage } from "./types/events";

/** Rules a sweep runs in one pass: the next pass, a minute later, takes the rest. */
const SCHEDULE_BATCH_SIZE = 100;

/** Times fall on the hour or half hour, so the rules due come in bursts. */
const SCHEDULE_CONCURRENCY = 10;

type ScheduledAutomationRule = WithGraphModel<
  AutomationRule,
  "project.account"
>;

/** When a rule's schedule runs next, or null when it has no schedule. */
export function getNextScheduledAt(
  graph: AutomationRuleGraph,
  now = new Date(),
): string | null {
  const { schedule } = graph.trigger;
  return schedule
    ? getNextAutomationScheduleTime(schedule, now).toISOString()
    : null;
}

/**
 * Move a rule to its next time. Guarded on the time as read: of two sweeps
 * reading the same time, only one moves it, so a rule runs once per time.
 */
async function advanceScheduledAt(
  automationRule: AutomationRule,
  now: Date,
  trx?: TransactionOrKnex,
): Promise<boolean> {
  const updated = await AutomationRule.query(trx)
    .patch({ nextScheduledAt: getNextScheduledAt(automationRule.graph, now) })
    .where({
      id: automationRule.id,
      nextScheduledAt: automationRule.nextScheduledAt,
    });
  return updated > 0;
}

/**
 * Run a rule whose schedule came, on the project's activity since its
 * previous time. A time the workers missed runs once, late; its next time is
 * after now. A period without activity sends nothing, and its run says so.
 */
async function runScheduledAutomationRule(
  automationRule: ScheduledAutomationRule,
  now: Date,
): Promise<void> {
  const { project, graph } = automationRule;
  const { schedule } = graph.trigger;
  invariant(schedule, "An automation rule without a schedule came due");
  const to = getPreviousAutomationScheduleTime(
    schedule,
    new Date(now.getTime() + 1),
  );
  const from = getPreviousAutomationScheduleTime(schedule, to);
  const summary = await getActivitySummary({
    project,
    from,
    to,
    timeZone: schedule.timeZone,
  });
  const message: AutomationMessage = {
    event: "schedule",
    payload: { project, summary },
  };
  const isEmpty = checkIsActivitySummaryEmpty(summary);
  const [plan, event] = await Promise.all([
    planSteps(isEmpty ? [] : graph.steps, createConditionFacts(message)),
    isEmpty
      ? null
      : prepareProjectEvent({
          name: "activity.summarized",
          project,
          automationRule,
          summary,
        }),
  ]);
  const recorded = await transaction(async (trx) => {
    if (!(await advanceScheduledAt(automationRule, now, trx))) {
      return null;
    }
    // Before the event, whose lock every event insert waits on.
    const { runIds, actionRuns } = await insertAutomationRuns(
      { message, rules: [{ automationRule, plan }] },
      { projectEventId: null, trx },
    );
    if (!event) {
      return { actionRuns, deliveries: [] };
    }
    const { event: projectEvent, deliveries } = await insertProjectEvent(
      event,
      trx,
    );
    await setAutomationRunsEvent({
      runIds,
      projectEventId: projectEvent.id,
      trx,
    });
    return { actionRuns, deliveries };
  });
  if (!recorded) {
    return;
  }
  await Promise.all([
    pushWebhookDeliveries(recorded.deliveries),
    recorded.actionRuns.length > 0
      ? automationJob.push(...recorded.actionRuns.map((run) => run.id))
      : null,
  ]);
}

/** Run the rules whose schedule came, each once. */
export async function runScheduledAutomationRules(now: Date): Promise<void> {
  const due = await AutomationRule.query()
    .withGraphFetched("project.account")
    .where("active", true)
    .where("nextScheduledAt", "<=", now.toISOString())
    .orderBy("nextScheduledAt")
    .limit(SCHEDULE_BATCH_SIZE);
  for (const rules of chunk(due, SCHEDULE_CONCURRENCY)) {
    await Promise.all(
      rules.map(async (automationRule) => {
        try {
          await runScheduledAutomationRule(automationRule, now);
        } catch (error) {
          Sentry.captureException(error);
          // Its next time, rather than every minute until it works.
          await advanceScheduledAt(automationRule, now);
        }
      }),
    );
  }
}
