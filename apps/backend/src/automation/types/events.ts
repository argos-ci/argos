import type {
  AutomationEvent,
  BuildAutomationEvent,
} from "@argos/schemas/automation-event";
import type { WithGraphModel } from "objection";

import type { TestChangeRate } from "@/audit-log/data";
import type {
  Build,
  BuildReview,
  BuildScreenshotBucket,
  Project,
  Test,
  TestResolution,
} from "@/database/models";

import type { ActivitySummary } from "./summary";

type BuildPayload = {
  build: Build;
  compareScreenshotBucket: BuildScreenshotBucket;
};

export type AutomationEventPayloads = {
  "build.completed": BuildPayload;
  "build.reviewed": BuildPayload & { buildReview: BuildReview };
  /** `build` is the reference build that caught the test changing again. */
  "test.regressed": BuildPayload & {
    test: Test;
    testResolution: TestResolution;
    /** Null when the test regressed on a change seen before its fix. */
    changeRate: TestChangeRate | null;
  };
  /** No build: the rule runs at a time, on the project's activity. */
  schedule: {
    project: WithGraphModel<Project, "account">;
    summary: ActivitySummary;
  };
};

export type AutomationMessage = {
  [E in AutomationEvent]: { event: E; payload: AutomationEventPayloads[E] };
}[AutomationEvent];

export type BuildAutomationMessage = Extract<
  AutomationMessage,
  { event: BuildAutomationEvent }
>;

export type ScheduleAutomationMessage = Extract<
  AutomationMessage,
  { event: "schedule" }
>;
