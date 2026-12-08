import type {
  AutomationBuildCondition,
  AutomationCondition,
  BuildBranchCondition,
  BuildConclusionCondition,
  BuildModeCondition,
  BuildNameCondition,
  BuildTypeCondition,
} from "@argos/schemas/automation-condition";
import { AutomationEvents } from "@argos/schemas/automation-event";
import type {
  AutomationConditionGroup,
  AutomationStep,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { minimatch } from "minimatch";

import { transaction } from "@/database";
import {
  AutomationActionRun,
  AutomationRule,
  AutomationRun,
  type BuildScreenshotBucket,
} from "@/database/models";

import type { AutomationActionTypeDef } from "./actions/schema";
import type { AutomationRuleGraph } from "./graph";
import { publishAutomationRunsChanged } from "./run-events";
import type { AutomationMessage } from "./types/events";

function getBuildFromPayload(message: AutomationMessage) {
  const { event, payload } = message;
  switch (event) {
    case AutomationEvents.BuildCompleted:
    case AutomationEvents.BuildReviewed: {
      const build = payload.build;
      return build;
    }

    default:
      assertNever(
        event,
        `[AutomationEngine] Unsupported event type for build extraction: ${event}`,
      );
  }
}

function getCompareScreenshotBucketFromPayload(
  message: AutomationMessage,
): BuildScreenshotBucket {
  return message.payload.compareScreenshotBucket;
}

/**
 * Checks if the build type matches the condition.
 */
function checkBuildTypeCondition(
  condition: BuildTypeCondition,
  message: AutomationMessage,
): boolean {
  const build = getBuildFromPayload(message);
  return build.type === condition.value;
}

/**
 * Checks if the build conclusion matches the condition.
 */
function checkBuildConclusionCondition(
  condition: BuildConclusionCondition,
  message: AutomationMessage,
): boolean {
  const build = getBuildFromPayload(message);
  return build.conclusion === condition.value;
}

/**
 * Checks if the build mode matches the condition.
 */
function checkBuildModeCondition(
  condition: BuildModeCondition,
  message: AutomationMessage,
): boolean {
  const build = getBuildFromPayload(message);
  return build.mode === condition.value;
}

/**
 * Checks if the build name matches the condition.
 */
function checkBuildNameCondition(
  condition: BuildNameCondition,
  message: AutomationMessage,
): boolean {
  const build = getBuildFromPayload(message);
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
  const compareScreenshotBucket =
    getCompareScreenshotBucketFromPayload(message);
  return options.glob
    ? minimatch(compareScreenshotBucket.branch, condition.value)
    : compareScreenshotBucket.branch === condition.value;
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
function evaluateCondition(
  condition: AutomationCondition,
  message: AutomationMessage,
): boolean {
  const { glob, negative, rawCondition } = unwrapCondition(condition);

  const conditionType = rawCondition.type;

  const result = (() => {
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

      default: {
        assertNever(conditionType);
      }
    }
  })();

  return negative ? !result : result;
}

/**
 * A group without conditions always matches, `any` included.
 */
function evaluateConditionGroup(
  group: AutomationConditionGroup,
  message: AutomationMessage,
): boolean {
  if (group.conditions.length === 0) {
    return true;
  }
  const check = (condition: AutomationCondition) =>
    evaluateCondition(condition, message);
  switch (group.match) {
    case "all":
      return group.conditions.every(check);
    case "any":
      return group.conditions.some(check);
    default:
      assertNever(group.match);
  }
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
function planAutomation(
  graph: AutomationRuleGraph,
  message: AutomationMessage,
): AutomationPlan | null {
  if (!evaluateConditionGroup(graph.trigger.when, message)) {
    return null;
  }
  const plan: AutomationPlan = { visitedNodeIds: [], actions: [] };
  function visit(steps: AutomationStep<AutomationActionTypeDef>[]) {
    for (const step of steps) {
      plan.visitedNodeIds.push(step.id);
      switch (step.type) {
        case "action": {
          plan.actions.push({ stepId: step.id, action: step.action });
          break;
        }
        case "branch": {
          const path =
            step.paths.find((path) =>
              evaluateConditionGroup(path.when, message),
            ) ?? step.otherwise;
          plan.visitedNodeIds.push(path.id);
          visit(path.steps);
          break;
        }
        default:
          assertNever(step);
      }
    }
  }
  visit(graph.steps);
  return plan;
}

export type TriggerAutomationProps = {
  projectId: string;
  message: AutomationMessage;
};

/**
 * Triggers automation rules for a given project and event.
 */
export async function triggerAutomation(
  args: TriggerAutomationProps,
): Promise<AutomationActionRun[]> {
  const { projectId, message } = args;
  const automationRules = await AutomationRule.query()
    .where("projectId", projectId)
    .where("active", true)
    .whereRaw(`graph->'trigger'->'events' @> ?::jsonb`, [
      JSON.stringify([message.event]),
    ]);

  const plannedRules = automationRules.flatMap((automationRule) => {
    const plan = planAutomation(automationRule.graph, message);
    return plan ? [{ automationRule, plan }] : [];
  });

  const automationActionRuns = await transaction(async (trx) => {
    const automationActionRuns = await Promise.all(
      plannedRules.map(async ({ automationRule, plan }) => {
        const automationRun = await AutomationRun.query(trx).insertAndFetch({
          automationRuleId: automationRule.id,
          visitedNodeIds: plan.visitedNodeIds,
          event: message.event,
          buildId: "build" in message.payload ? message.payload.build.id : null,
          buildReviewId:
            "buildReview" in message.payload
              ? message.payload.buildReview.id
              : null,
        });

        // A path can end without an action: the run still records that the
        // rule fired.
        if (plan.actions.length === 0) {
          return [];
        }

        return AutomationActionRun.query(trx).insertAndFetch(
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
      }),
    );

    return automationActionRuns.flat();
  });
  await Promise.all(
    plannedRules.map(({ automationRule }) =>
      publishAutomationRunsChanged(automationRule.id),
    ),
  );
  return automationActionRuns;
}
