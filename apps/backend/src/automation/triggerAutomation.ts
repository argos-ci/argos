import {
  checkIsFlakinessCountStatus,
  type AutomationBuildCondition,
  type AutomationCondition,
  type BuildBranchCondition,
  type BuildConclusionCondition,
  type BuildMergeQueueCondition,
  type BuildModeCondition,
  type BuildNameCondition,
  type BuildScreenshotCountCondition,
  type BuildTypeCondition,
  type ReviewByCondition,
  type ReviewStateCondition,
  type TestNameCondition,
} from "@argos/schemas/automation-condition";
import { AutomationEvents } from "@argos/schemas/automation-event";
import type {
  AutomationConditionGroup,
  AutomationStep,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { minimatch } from "minimatch";

import {
  countBuildFlakyChanges,
  type FlakinessCounts,
} from "@/build/flaky-changes";
import { transaction, type TransactionOrKnex } from "@/database";
import {
  AutomationActionRun,
  AutomationRule,
  AutomationRun,
  type BuildReview,
} from "@/database/models";

import type { AutomationActionTypeDef } from "./actions/schema";
import type { AutomationRuleGraph } from "./graph";
import type { AutomationMessage } from "./types/events";

/**
 * Checks if the build type matches the condition.
 */
function checkBuildTypeCondition(
  condition: BuildTypeCondition,
  message: AutomationMessage,
): boolean {
  const build = message.payload.build;
  return build.type === condition.value;
}

/**
 * Checks if the build conclusion matches the condition.
 */
function checkBuildConclusionCondition(
  condition: BuildConclusionCondition,
  message: AutomationMessage,
): boolean {
  const build = message.payload.build;
  return build.conclusion === condition.value;
}

/**
 * Checks if the build mode matches the condition.
 */
function checkBuildModeCondition(
  condition: BuildModeCondition,
  message: AutomationMessage,
): boolean {
  const build = message.payload.build;
  return build.mode === condition.value;
}

/**
 * Checks if the build name matches the condition.
 */
function checkBuildNameCondition(
  condition: BuildNameCondition,
  message: AutomationMessage,
): boolean {
  const build = message.payload.build;
  return build.name === condition.value;
}

/**
 * Checks if the build branch matches the condition glob.
 */
function checkBuildBranchCondition(
  condition: BuildBranchCondition,
  message: AutomationMessage,
  options: { glob: boolean },
): boolean {
  const { compareScreenshotBucket } = message.payload;
  return options.glob
    ? minimatch(compareScreenshotBucket.branch, condition.value)
    : compareScreenshotBucket.branch === condition.value;
}

function checkBuildMergeQueueCondition(
  condition: BuildMergeQueueCondition,
  message: AutomationMessage,
): boolean {
  const build = message.payload.build;
  return build.mergeQueue === condition.value;
}

type ConditionFacts = {
  message: AutomationMessage;
  /**
   * Counted once, the first time a condition asks: it reads the test stats of
   * every change.
   */
  getFlakinessCounts: () => Promise<FlakinessCounts>;
};

async function getScreenshotCount(
  status: BuildScreenshotCountCondition["status"],
  facts: ConditionFacts,
): Promise<number | null> {
  if (checkIsFlakinessCountStatus(status)) {
    return (await facts.getFlakinessCounts())[status];
  }
  // A build concluded before stats were recorded has none to count.
  return facts.message.payload.build.stats?.[status] ?? null;
}

async function checkBuildScreenshotCountCondition(
  condition: BuildScreenshotCountCondition,
  facts: ConditionFacts,
): Promise<boolean> {
  const count = await getScreenshotCount(condition.status, facts);
  if (count === null) {
    return false;
  }
  switch (condition.operator) {
    case "gt":
      return count > condition.value;
    case "lt":
      return count < condition.value;
    default:
      assertNever(condition.operator);
  }
}

/**
 * The review of a `build.reviewed` event: saving a graph refuses a review
 * condition on a trigger listening to another event.
 */
function getReviewFromPayload(message: AutomationMessage): BuildReview {
  invariant(
    message.event === AutomationEvents.BuildReviewed,
    `A review condition was tested on ${message.event}, which has no review`,
  );
  return message.payload.buildReview;
}

function checkReviewStateCondition(
  condition: ReviewStateCondition,
  message: AutomationMessage,
): boolean {
  return getReviewFromPayload(message).state === condition.value;
}

function getReviewBy(review: BuildReview): ReviewByCondition["value"] {
  if (review.automatic) {
    return "argos";
  }
  return review.agent ? "agent" : "person";
}

function checkReviewByCondition(
  condition: ReviewByCondition,
  message: AutomationMessage,
): boolean {
  return getReviewBy(getReviewFromPayload(message)) === condition.value;
}

/**
 * Saving a graph refuses a test name condition on a trigger listening to an
 * event without a test.
 */
function checkTestNameCondition(
  condition: TestNameCondition,
  message: AutomationMessage,
): boolean {
  invariant(
    message.event === AutomationEvents.TestRegressed,
    `A test name condition was tested on ${message.event}, which has no test`,
  );
  return minimatch(message.payload.test.name, condition.value);
}

function unwrapCondition(condition: AutomationCondition): {
  glob: boolean;
  negative: boolean;
  rawCondition: AutomationBuildCondition;
} {
  if ("not" in condition) {
    const unwrapped = unwrapCondition(condition.not);
    return { ...unwrapped, negative: !unwrapped.negative };
  }
  if ("glob" in condition) {
    return { glob: true, negative: false, rawCondition: condition.glob };
  }
  return { glob: false, negative: false, rawCondition: condition };
}

/**
 * Evaluates a single automation condition.
 */
async function evaluateCondition(
  condition: AutomationCondition,
  facts: ConditionFacts,
): Promise<boolean> {
  const { glob, negative, rawCondition } = unwrapCondition(condition);
  const { message } = facts;

  const conditionType = rawCondition.type;

  const result = await (() => {
    switch (conditionType) {
      case "build-branch": {
        return checkBuildBranchCondition(rawCondition, message, { glob });
      }

      case "build-type": {
        return checkBuildTypeCondition(rawCondition, message);
      }

      case "build-conclusion": {
        return checkBuildConclusionCondition(rawCondition, message);
      }

      case "build-mode": {
        return checkBuildModeCondition(rawCondition, message);
      }

      case "build-name": {
        return checkBuildNameCondition(rawCondition, message);
      }

      case "build-merge-queue": {
        return checkBuildMergeQueueCondition(rawCondition, message);
      }

      case "build-screenshot-count": {
        return checkBuildScreenshotCountCondition(rawCondition, facts);
      }

      case "review-state": {
        return checkReviewStateCondition(rawCondition, message);
      }

      case "review-by": {
        return checkReviewByCondition(rawCondition, message);
      }

      case "test-name": {
        return checkTestNameCondition(rawCondition, message);
      }

      default: {
        assertNever(conditionType);
      }
    }
  })();

  return negative ? !result : result;
}

/**
 * A group without conditions always matches, `any` included. Conditions are
 * tested in order and stop at the first that decides, so a costly one after a
 * cheap one that fails is never tested.
 */
async function evaluateConditionGroup(
  group: AutomationConditionGroup,
  facts: ConditionFacts,
): Promise<boolean> {
  if (group.conditions.length === 0) {
    return true;
  }
  const decisive = (() => {
    switch (group.match) {
      case "all":
        return false;
      case "any":
        return true;
      default:
        assertNever(group.match);
    }
  })();
  for (const condition of group.conditions) {
    if ((await evaluateCondition(condition, facts)) === decisive) {
      return decisive;
    }
  }
  return !decisive;
}

type AutomationPlan = {
  /** The steps and branch paths the run goes through, in order. */
  visitedNodeIds: string[];
  /** The actions it runs, in order, with the step each comes from. */
  actions: { stepId: string; action: AutomationActionTypeDef }[];
};

/**
 * What a rule runs for a message, or null when its trigger does not match.
 * Every condition is about the message, so each branch can be decided before
 * anything runs.
 */
async function planAutomation(
  graph: AutomationRuleGraph,
  facts: ConditionFacts,
): Promise<AutomationPlan | null> {
  if (!(await evaluateConditionGroup(graph.trigger.when, facts))) {
    return null;
  }
  const plan: AutomationPlan = { visitedNodeIds: [], actions: [] };
  async function findPath(
    step: Extract<AutomationStep<AutomationActionTypeDef>, { type: "branch" }>,
  ) {
    for (const path of step.paths) {
      if (await evaluateConditionGroup(path.when, facts)) {
        return path;
      }
    }
    return step.otherwise;
  }
  async function visit(steps: AutomationStep<AutomationActionTypeDef>[]) {
    for (const step of steps) {
      plan.visitedNodeIds.push(step.id);
      switch (step.type) {
        case "action": {
          plan.actions.push({ stepId: step.id, action: step.action });
          break;
        }
        case "branch": {
          const path = await findPath(step);
          plan.visitedNodeIds.push(path.id);
          await visit(path.steps);
          break;
        }
        default:
          assertNever(step);
      }
    }
  }
  await visit(graph.steps);
  return plan;
}

type PlannedAutomationRuns = {
  message: AutomationMessage;
  rules: { automationRule: AutomationRule; plan: AutomationPlan }[];
};

/**
 * What the project's rules run for a message. It only reads, so it can run
 * ahead of the transaction recording what the message is about.
 */
export async function planAutomationRuns(args: {
  projectId: string;
  message: AutomationMessage;
}): Promise<PlannedAutomationRuns> {
  const { projectId, message } = args;
  const automationRules = await AutomationRule.query()
    .where("projectId", projectId)
    .where("active", true)
    .whereRaw(`graph->'trigger'->'events' @> ?::jsonb`, [
      JSON.stringify([message.event]),
    ]);

  let flakinessCounts: Promise<FlakinessCounts> | null = null;
  const facts: ConditionFacts = {
    message,
    getFlakinessCounts: () =>
      (flakinessCounts ??= countBuildFlakyChanges(message.payload.build)),
  };
  const rules = (
    await Promise.all(
      automationRules.map(async (automationRule) => {
        const plan = await planAutomation(automationRule.graph, facts);
        return plan ? [{ automationRule, plan }] : [];
      }),
    )
  ).flat();
  return { message, rules };
}

/**
 * Record the planned runs in the caller's transaction. Returns their ids, and
 * their action runs to push to the automation job once it commits.
 */
export async function insertAutomationRuns(
  planned: PlannedAutomationRuns,
  options: {
    /** The event recorded for the message, null when not recorded (yet). */
    projectEventId: string | null;
    trx: TransactionOrKnex;
  },
): Promise<{ runIds: string[]; actionRuns: AutomationActionRun[] }> {
  const { message } = planned;
  const { projectEventId, trx } = options;
  const runs = await Promise.all(
    planned.rules.map(async ({ automationRule, plan }) => {
      const automationRun = await AutomationRun.query(trx).insert({
        automationRuleId: automationRule.id,
        visitedNodeIds: plan.visitedNodeIds,
        event: message.event,
        buildId: message.payload.build.id,
        buildReviewId:
          "buildReview" in message.payload
            ? message.payload.buildReview.id
            : null,
        testResolutionId:
          "testResolution" in message.payload
            ? message.payload.testResolution.id
            : null,
        projectEventId,
      });

      // A path can end without an action: the run still records that the
      // rule fired.
      const actionRuns =
        plan.actions.length === 0
          ? []
          : await AutomationActionRun.query(trx).insert(
              plan.actions.map(({ stepId, action }) => ({
                stepId,
                conclusion: null,
                failureReason: null,
                automationRunId: automationRun.id,
                action: action.action,
                actionPayload: action.actionPayload,
                processedAt: null,
                completedAt: null,
                jobStatus: "pending" as const,
              })),
            );
      return { runId: automationRun.id, actionRuns };
    }),
  );
  return {
    runIds: runs.map((run) => run.runId),
    actionRuns: runs.flatMap((run) => run.actionRuns),
  };
}

/**
 * Record the event runs were triggered with, once their transaction recorded
 * it: a rule calling a webhook sends it.
 */
export async function setAutomationRunsEvent(input: {
  runIds: string[];
  projectEventId: string;
  trx: TransactionOrKnex;
}): Promise<void> {
  const { runIds, projectEventId, trx } = input;
  if (runIds.length > 0) {
    await AutomationRun.query(trx)
      .patch({ projectEventId })
      .whereIn("id", runIds);
  }
}

/**
 * Plan and record the runs of the project's rules for a message, in a
 * transaction of their own.
 */
export async function triggerAutomation(args: {
  projectId: string;
  message: AutomationMessage;
  /** The event recorded for the message, null when recording it failed. */
  projectEventId: string | null;
}): Promise<AutomationActionRun[]> {
  const planned = await planAutomationRuns(args);
  if (planned.rules.length === 0) {
    return [];
  }
  const { actionRuns } = await transaction((trx) =>
    insertAutomationRuns(planned, { projectEventId: args.projectEventId, trx }),
  );
  return actionRuns;
}
