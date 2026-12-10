import type { AutomationEvent } from "@argos/schemas/automation-event";

import type { TestChangeRate } from "@/audit-log/data";
import type {
  Build,
  BuildReview,
  BuildScreenshotBucket,
  Test,
  TestResolution,
} from "@/database/models";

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
};

export type AutomationMessage = {
  [E in AutomationEvent]: { event: E; payload: AutomationEventPayloads[E] };
}[AutomationEvent];
