import type { AutomationEvent } from "@argos/schemas/automation-event";

import type {
  Build,
  BuildReview,
  BuildScreenshotBucket,
} from "@/database/models";

type AutomationEventPayload<Event extends AutomationEvent> =
  Event extends "build.completed"
    ? { build: Build; compareScreenshotBucket: BuildScreenshotBucket }
    : Event extends "build.reviewed"
      ? {
          build: Build;
          compareScreenshotBucket: BuildScreenshotBucket;
          buildReview: BuildReview;
        }
      : never;

export type AutomationMessage = {
  [E in AutomationEvent]: { event: E; payload: AutomationEventPayload<E> };
}[AutomationEvent];
