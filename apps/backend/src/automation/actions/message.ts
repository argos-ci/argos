import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { WithGraphModel } from "objection";

import { getBuildReviewLabelParts } from "@/build/label";
import {
  AuditTrail,
  type AutomationActionRun,
  type AutomationRun,
  type Build,
  type BuildReview,
  type TestResolution,
} from "@/database/models";
import { UnretryableError } from "@/job-core";

import { AutomationActionFailureError } from "../automationActionError";
import {
  type AutomationEventPayloads,
  type AutomationMessage,
} from "../types/events";

/**
 * The payload of a regression, with the change rate its audit log recorded:
 * the regression job computes it once, then only the log keeps it.
 */
export async function getTestRegressedPayload(input: {
  build: WithGraphModel<Build, "compareScreenshotBucket">;
  testResolution: WithGraphModel<TestResolution, "test">;
}): Promise<AutomationEventPayloads["test.regressed"]> {
  const { build, testResolution } = input;
  const auditTrail = await AuditTrail.query().findOne({
    action: "test.regressed",
    testId: testResolution.testId,
    buildId: build.id,
  });
  return {
    build,
    compareScreenshotBucket: build.compareScreenshotBucket,
    test: testResolution.test,
    testResolution,
    changeRate: auditTrail?.$getTestRegressedData()?.changeRate ?? null,
  };
}

/** The relations a run's message is rebuilt from. */
export const MESSAGE_GRAPH =
  "[build.compareScreenshotBucket,buildReview,testResolution.test]";

/**
 * Rebuild the `AutomationMessage` an action run was created for.
 *
 * Shared by every action: the graph to fetch and the per-event payload are a
 * property of the event, not of the destination.
 */
export async function getAutomationMessage(
  actionRun: AutomationActionRun,
): Promise<AutomationMessage> {
  const { automationRun } = await actionRun.$fetchGraph(
    `automationRun.${MESSAGE_GRAPH}`,
  );
  return getAutomationRunMessage(automationRun);
}

/** Rebuild the `AutomationMessage` a run was triggered with. */
export async function getAutomationRunMessage(
  automationRun: WithGraphModel<AutomationRun, typeof MESSAGE_GRAPH>,
): Promise<AutomationMessage> {
  switch (automationRun.event) {
    case "build.completed": {
      invariant(
        automationRun.build,
        "build relation not found",
        UnretryableError,
      );
      return {
        event: automationRun.event,
        payload: {
          build: automationRun.build,
          compareScreenshotBucket: automationRun.build.compareScreenshotBucket,
        },
      };
    }
    case "build.reviewed": {
      invariant(
        automationRun.build,
        "build relation not found",
        UnretryableError,
      );
      invariant(
        automationRun.buildReview,
        "buildReview relation not found",
        UnretryableError,
      );
      return {
        event: automationRun.event,
        payload: {
          build: automationRun.build,
          compareScreenshotBucket: automationRun.build.compareScreenshotBucket,
          buildReview: automationRun.buildReview,
        },
      };
    }
    case "test.regressed": {
      const { build, testResolution } = automationRun;
      invariant(build, "build relation not found", UnretryableError);
      invariant(
        testResolution,
        "The visual test is no longer regressed: it was unresolved or deleted.",
        AutomationActionFailureError,
      );
      return {
        event: automationRun.event,
        payload: await getTestRegressedPayload({ build, testResolution }),
      };
    }
    case "schedule": {
      const { summary } = automationRun;
      invariant(summary, "A scheduled run has no summary", UnretryableError);
      const { automationRule } = await automationRun.$fetchGraph(
        "automationRule.project.account",
      );
      return {
        event: automationRun.event,
        payload: { project: automationRule.project, summary },
      };
    }
    default:
      assertNever(automationRun.event);
  }
}

/**
 * "Approved by Jane", the reviewer's name escaped for the message it goes in:
 * they choose it.
 */
export async function getReviewLabel(
  buildReview: BuildReview,
  escape: (text: string) => string,
): Promise<{ emoji: string; text: string }> {
  const { user } = await buildReview.$clone().$fetchGraph("user.account");
  return getBuildReviewLabelParts(
    buildReview.state,
    escape(user?.account?.displayName ?? "Unknown"),
  );
}
