import { AutomationEvents } from "@argos/schemas/automation-event";
import type {
  AutomationReviewOutcome,
  AutomationStep,
} from "@argos/schemas/automation-graph";
import { getAutomationStepPaths } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";
import type { QueryBuilder, WithGraphModel } from "objection";

import { getNewerBuild, queryBuildLineage } from "@/build/lineage";
import { transaction, type TransactionOrKnex } from "@/database";
import {
  AutomationRun,
  type AutomationRunCancelReason,
  type Build,
  type BuildReview,
  type BuildScreenshotBucket,
} from "@/database/models";
import { UnretryableError } from "@/job-core";

import { getAutomationRunMessage, MESSAGE_GRAPH } from "./actions/message";
import type { AutomationActionTypeDef } from "./actions/schema";
import { job as automationJob } from "./job";
import {
  createConditionFacts,
  getWaitColumns,
  getWaitUntil,
  insertActionRuns,
  planSteps,
  type ConditionFacts,
} from "./triggerAutomation";

type AutomationStepDef = AutomationStep<AutomationActionTypeDef>;
type WaitStep = Extract<AutomationStepDef, { type: "delay" | "waitForReview" }>;
type WaitingRun = WithGraphModel<AutomationRun, "automationRule">;

/** Runs a sweep resumes in one pass: the next pass, a minute later, takes the rest. */
const RESUME_BATCH_SIZE = 100;

/** How long a run whose resume failed waits before the next try. */
const RETRY_MINUTES = 10;

/** The run's wait, as it was read: a write guarded on it claims the wait. */
function whereStillWaiting(automationRun: AutomationRun) {
  return {
    id: automationRun.id,
    waitStepId: automationRun.waitStepId,
    waitUntil: automationRun.waitUntil,
  };
}

function cancelWaits(
  query: QueryBuilder<AutomationRun>,
  reason: AutomationRunCancelReason,
) {
  return query
    .whereNotNull("waitUntil")
    .patch({ waitUntil: null, cancelReason: reason });
}

/** The wait step a run stopped at, and the steps after it on its path. */
function findWaitStep(
  steps: AutomationStepDef[],
  stepId: string,
): { step: WaitStep; following: AutomationStepDef[] } | null {
  for (const [index, step] of steps.entries()) {
    if (step.id === stepId) {
      return step.type === "delay" || step.type === "waitForReview"
        ? { step, following: steps.slice(index + 1) }
        : null;
    }
    for (const { path } of getAutomationStepPaths(step)) {
      const found = findWaitStep(path.steps, stepId);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/** What a wait goes on with once it ends. */
function getWaitContinuation(
  found: { step: WaitStep; following: AutomationStepDef[] },
  end: AutomationReviewOutcome,
): { pathId: string | null; steps: AutomationStepDef[] } {
  switch (found.step.type) {
    case "delay":
      return { pathId: null, steps: found.following };
    case "waitForReview": {
      const path = found.step[end];
      return { pathId: path.id, steps: path.steps };
    }
  }
}

/**
 * Go on with a waiting run once its wait ends, against its rule as it stands.
 * Does nothing when the run no longer waits: another end came first.
 */
async function resumeAutomationRun(input: {
  automationRun: WaitingRun;
  /** Timed out for a delay or a review timeout that ran out. */
  end: AutomationReviewOutcome;
  getFacts: () => Promise<ConditionFacts>;
}): Promise<void> {
  const { automationRun, end } = input;
  const { automationRule, waitStepId, visitedNodeIds } = automationRun;
  invariant(waitStepId, "A waiting automation run has no wait step");
  invariant(visitedNodeIds, "A waiting automation run has no visited nodes");
  const stillWaiting = () =>
    AutomationRun.query().where(whereStillWaiting(automationRun));
  if (!automationRule.active) {
    await cancelWaits(stillWaiting(), "ruleDeactivated");
    return;
  }
  const found = findWaitStep(automationRule.graph.steps, waitStepId);
  if (!found) {
    await cancelWaits(stillWaiting(), "stepRemoved");
    return;
  }
  // A delay ends with its time only: the Wait for review after it reads a
  // review that came during it.
  if (found.step.type === "delay" && end !== "timedOut") {
    return;
  }
  const facts = await input.getFacts().catch((error: unknown) => {
    if (error instanceof UnretryableError) {
      return null;
    }
    throw error;
  });
  if (!facts) {
    await cancelWaits(stillWaiting(), "sourceGone");
    return;
  }
  // Read again before timing out: the review may have come while the run was
  // being recorded, or its resume may have failed.
  const decision =
    found.step.type === "waitForReview" && end === "timedOut"
      ? await facts.getReviewDecision()
      : null;
  const next = getWaitContinuation(found, decision ?? end);
  const plan = await planSteps(next.steps, facts);
  const actionRuns = await transaction(async (trx) => {
    // Guarded on the wait as read: when the sweep and a review end it at
    // once, the second finds it claimed and does nothing.
    const claimed = await AutomationRun.query(trx)
      .patch({
        visitedNodeIds: [
          ...visitedNodeIds,
          ...(next.pathId ? [next.pathId] : []),
          ...plan.visitedNodeIds,
        ],
        ...getWaitColumns(plan.wait),
      })
      .where(whereStillWaiting(automationRun));
    if (claimed === 0) {
      return [];
    }
    return insertActionRuns({
      automationRunId: automationRun.id,
      actions: plan.actions,
      trx,
    });
  });
  if (actionRuns.length > 0) {
    await automationJob.push(...actionRuns.map((actionRun) => actionRun.id));
  }
}

/**
 * Resume the runs whose wait ran out: a delay that elapsed, a review that
 * timed out. A run that fails goes back in line for a later pass, so it
 * doesn't hold up the runs due after it.
 */
export async function resumeDueAutomationRuns(now: Date): Promise<void> {
  const due = await AutomationRun.query()
    .withGraphFetched(MESSAGE_GRAPH)
    .withGraphFetched("automationRule")
    .where("waitUntil", "<=", now.toISOString())
    .orderBy("waitUntil")
    .limit(RESUME_BATCH_SIZE);
  for (const automationRun of due) {
    try {
      await resumeAutomationRun({
        automationRun,
        end: "timedOut",
        getFacts: async () =>
          createConditionFacts(await getAutomationRunMessage(automationRun)),
      });
    } catch (error) {
      Sentry.captureException(error);
      await AutomationRun.query()
        .patch({ waitUntil: getWaitUntil(RETRY_MINUTES) })
        .where(whereStillWaiting(automationRun));
    }
  }
}

export async function resumeAutomationRunsOnReview(input: {
  build: Build;
  compareScreenshotBucket: BuildScreenshotBucket;
  buildReview: BuildReview;
}): Promise<void> {
  const { build, compareScreenshotBucket, buildReview } = input;
  // A comment leaves the build to be reviewed.
  if (buildReview.state !== "approved" && buildReview.state !== "rejected") {
    return;
  }
  const waiting = await AutomationRun.query()
    .withGraphFetched("automationRule")
    .where("buildId", build.id)
    // The only event a Wait for review runs on.
    .where("event", AutomationEvents.BuildCompleted)
    .whereNotNull("waitUntil");
  // Every run is on the same build and event: they share one message.
  const facts = createConditionFacts({
    event: AutomationEvents.BuildCompleted,
    payload: { build, compareScreenshotBucket },
  });
  for (const automationRun of waiting) {
    // The review is recorded: a run that fails here still reads it when its
    // wait times out, so it neither fails the review nor holds up the others.
    try {
      await resumeAutomationRun({
        automationRun,
        end: buildReview.state,
        getFacts: async () => facts,
      });
    } catch (error) {
      Sentry.captureException(error);
    }
  }
}

/**
 * Cancel the waits on the earlier builds of the pull request a build replaces:
 * nobody reviews those builds anymore, so a reminder about one would be noise.
 */
export async function cancelReplacedAutomationRunWaits(input: {
  build: Build;
  compareScreenshotBucket: BuildScreenshotBucket;
}): Promise<void> {
  const { build, compareScreenshotBucket } = input;
  // A branch's builds aren't reviewed instead of one another.
  if (!build.githubPullRequestId && !build.originPullRequestId) {
    return;
  }
  const lineage = { build, compareBucket: compareScreenshotBucket };
  const waiting = await AutomationRun.query()
    .select("id")
    .whereNotNull("waitUntil")
    .whereIn(
      "buildId",
      queryBuildLineage(lineage)
        .select("builds.id")
        .whereNot("builds.id", build.id),
    );
  // A CI re-run of an older commit replaces nothing.
  if (waiting.length === 0 || (await getNewerBuild(lineage))) {
    return;
  }
  await cancelWaits(
    AutomationRun.query().whereIn(
      "id",
      waiting.map((automationRun) => automationRun.id),
    ),
    "replaced",
  );
}

/** Cancel the waits of a rule being deactivated, in its transaction. */
export async function cancelAutomationRuleWaits(input: {
  automationRuleId: string;
  trx: TransactionOrKnex;
}): Promise<void> {
  await cancelWaits(
    AutomationRun.query(input.trx).where(
      "automationRuleId",
      input.automationRuleId,
    ),
    "ruleDeactivated",
  );
}
