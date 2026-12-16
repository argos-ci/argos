import { z } from "zod";

export const AutomationEvents = {
  BuildCompleted: "build.completed",
  BuildReviewed: "build.reviewed",
  TestRegressed: "test.regressed",
  Schedule: "schedule",
} as const;

export const AutomationEventSchema = z.enum(AutomationEvents);

export type AutomationEvent = z.infer<typeof AutomationEventSchema>;

/** Each event as the editor and its errors name it. */
export const AUTOMATION_EVENT_LABELS: Record<AutomationEvent, string> = {
  [AutomationEvents.BuildCompleted]: "Build Completed",
  [AutomationEvents.BuildReviewed]: "Build Reviewed",
  [AutomationEvents.TestRegressed]: "Visual Test Regressed",
  [AutomationEvents.Schedule]: "Schedule",
};

/** The events about a build, which every build condition can be tested on. */
export type BuildAutomationEvent = Exclude<
  AutomationEvent,
  typeof AutomationEvents.Schedule
>;

export const BUILD_AUTOMATION_EVENTS = Object.values(AutomationEvents).filter(
  (event): event is BuildAutomationEvent => event !== AutomationEvents.Schedule,
);
