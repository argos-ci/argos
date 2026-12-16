import { z } from "zod";

import {
  AUTOMATION_EVENT_LABELS,
  AutomationEvents,
  type AutomationEvent,
} from "./automation-event.js";
import type { BuildStats } from "./build-stats.js";
import { BuildConclusionSchema } from "./build-status.js";
import { BuildTypeSchema } from "./build-type.js";

const BuildModeSchema = z.enum(["ci", "monitoring"]);

/** A choice a form starts empty, required to save. */
function requiredChoice<T extends z.ZodType>(schema: T) {
  return schema.nullable().refine((val) => val !== null, { error: "Required" });
}

const BuildConclusionConditionSchema = z.object({
  type: z.literal("build-conclusion"),
  value: requiredChoice(BuildConclusionSchema),
});

export type BuildConclusionCondition = z.output<
  typeof BuildConclusionConditionSchema
>;

/** The text a condition compares, or a glob: every event tests it. */
const ConditionTextSchema = z
  .string()
  .nonempty({ error: "Required" })
  .max(255, { error: "Must be 255 characters or less" });

const BuildNameConditionSchema = z.object({
  type: z.literal("build-name"),
  value: ConditionTextSchema,
});

export type BuildNameCondition = z.output<typeof BuildNameConditionSchema>;

const BuildBranchConditionSchema = z.object({
  type: z.literal("build-branch"),
  value: ConditionTextSchema,
});

export type BuildBranchCondition = z.output<typeof BuildBranchConditionSchema>;

const BuildModeConditionSchema = z.object({
  type: z.literal("build-mode"),
  value: requiredChoice(BuildModeSchema),
});

export type BuildModeCondition = z.output<typeof BuildModeConditionSchema>;

const BuildTypeConditionSchema = z.object({
  type: z.literal("build-type"),
  value: requiredChoice(BuildTypeSchema),
});

export type BuildTypeCondition = z.infer<typeof BuildTypeConditionSchema>;

const BuildMergeQueueConditionSchema = z.object({
  type: z.literal("build-merge-queue"),
  value: z.boolean().meta({
    description: "Whether the build ran in a merge queue.",
  }),
});

export type BuildMergeQueueCondition = z.output<
  typeof BuildMergeQueueConditionSchema
>;

const BUILD_STATS_COUNT_STATUSES = [
  "changed",
  "added",
  "removed",
  "failure",
  "ignored",
] as const satisfies (keyof BuildStats)[];

/**
 * The changed screenshots, split by whether Argos considers the change flaky
 * (`checkIsFlakyChange`). Only counted when a rule counts them: it reads the
 * test stats of every change.
 */
const FLAKINESS_COUNT_STATUSES = ["flaky", "not-flaky"] as const;

export type FlakinessCountStatus = (typeof FLAKINESS_COUNT_STATUSES)[number];

export const SCREENSHOT_COUNT_STATUSES = [
  ...BUILD_STATS_COUNT_STATUSES,
  ...FLAKINESS_COUNT_STATUSES,
] as const;

export type ScreenshotCountStatus = (typeof SCREENSHOT_COUNT_STATUSES)[number];

export function checkIsFlakinessCountStatus(
  status: ScreenshotCountStatus,
): status is FlakinessCountStatus {
  return FLAKINESS_COUNT_STATUSES.some((flakiness) => flakiness === status);
}

const BuildScreenshotCountConditionSchema = z.object({
  type: z.literal("build-screenshot-count"),
  status: z.enum(SCREENSHOT_COUNT_STATUSES).meta({
    description:
      "The screenshots counted, by how they compare. `flaky` and `not-flaky` split the changed ones: a change is flaky when Argos saw it more than once over the last 7 days, or its snapshot test's flakiness over them is 0.35 or more.",
  }),
  operator: z.enum(["gt", "lt"]).meta({
    description: "`gt`: more than `value`. `lt`: fewer than `value`.",
  }),
  value: z
    .number({ error: "Enter a number" })
    .int({ error: "Enter a whole number" })
    .min(0, { error: "Must be 0 or more" }),
});

export type BuildScreenshotCountCondition = z.output<
  typeof BuildScreenshotCountConditionSchema
>;

const ReviewStateConditionSchema = z.object({
  type: z.literal("review-state"),
  value: requiredChoice(z.enum(["approved", "rejected", "commented"])),
});

export type ReviewStateCondition = z.output<typeof ReviewStateConditionSchema>;

const ReviewByConditionSchema = z.object({
  type: z.literal("review-by"),
  value: requiredChoice(z.enum(["person", "agent", "argos"])).meta({
    description:
      "`person`: the reviewer, directly. `agent`: a coding agent, on the reviewer's behalf. `argos`: an automatic approval.",
  }),
});

export type ReviewByCondition = z.output<typeof ReviewByConditionSchema>;

const TestNameConditionSchema = z.object({
  type: z.literal("test-name"),
  value: ConditionTextSchema.meta({
    description:
      "A glob pattern the snapshot test's name matches, such as `checkout/*`.",
  }),
});

export type TestNameCondition = z.output<typeof TestNameConditionSchema>;

/**
 * The conditions comparing one value, which `not` negates. A count has its
 * own operators, and the merge queue is a yes or a no.
 */
const NEGATABLE_CONDITION_SCHEMAS = [
  BuildBranchConditionSchema,
  BuildConclusionConditionSchema,
  BuildModeConditionSchema,
  BuildNameConditionSchema,
  BuildTypeConditionSchema,
  ReviewByConditionSchema,
  ReviewStateConditionSchema,
  TestNameConditionSchema,
] as const;

/** Every condition, on the build, its review, or the test that regressed. */
export const AutomationBuildConditionSchema = z.discriminatedUnion("type", [
  ...NEGATABLE_CONDITION_SCHEMAS,
  BuildMergeQueueConditionSchema,
  BuildScreenshotCountConditionSchema,
]);

export type AutomationBuildCondition = z.output<
  typeof AutomationBuildConditionSchema
>;
export type AutomationInputBuildCondition = z.input<
  typeof AutomationBuildConditionSchema
>;

const AutomationGlobConditionSchema = z.object({
  glob: BuildBranchConditionSchema,
});

export type AutomationGlobCondition = z.output<
  typeof AutomationGlobConditionSchema
>;
export type AutomationInputGlobCondition = z.input<
  typeof AutomationGlobConditionSchema
>;

const AutomationNotConditionSchema = z.object({
  not: z.union([
    z.discriminatedUnion("type", NEGATABLE_CONDITION_SCHEMAS),
    AutomationGlobConditionSchema,
  ]),
});

export type AutomationInputNotCondition = z.input<
  typeof AutomationNotConditionSchema
>;

export const AutomationConditionSchema = z.union([
  AutomationBuildConditionSchema,
  AutomationGlobConditionSchema,
  AutomationNotConditionSchema,
]);

export type AutomationCondition = z.output<typeof AutomationConditionSchema>;
export type AutomationInputCondition = z.input<
  typeof AutomationConditionSchema
>;

/** The condition inside its `not` and `glob` wrappers. */
export function getBuildCondition(
  condition: AutomationInputCondition,
): AutomationInputBuildCondition {
  const comparable = "not" in condition ? condition.not : condition;
  return "glob" in comparable ? comparable.glob : comparable;
}

/**
 * The only event a condition can be tested on, named as its error says it, or
 * null for every event: a review condition needs a review, which only
 * `build.reviewed` carries, and a test name needs the test of `test.regressed`.
 */
function getConditionEvent(
  type: AutomationInputBuildCondition["type"],
): { event: AutomationEvent; subject: string } | null {
  switch (type) {
    case "review-state":
    case "review-by":
      return { event: AutomationEvents.BuildReviewed, subject: "Review" };
    case "test-name":
      return {
        event: AutomationEvents.TestRegressed,
        subject: "Snapshot name",
      };
    default:
      return null;
  }
}

/**
 * Why a condition can't be tested on every event of a trigger, or null when
 * it can. Every condition is about a build, which a schedule has none of.
 */
export function getConditionEventsIssue(
  type: AutomationInputBuildCondition["type"],
  events: readonly AutomationEvent[],
): string | null {
  if (events.includes(AutomationEvents.Schedule)) {
    return "Conditions don't run on Schedule";
  }
  const only = getConditionEvent(type);
  if (
    !only ||
    (events.length > 0 && events.every((event) => event === only.event))
  ) {
    return null;
  }
  return `${only.subject} conditions need ${AUTOMATION_EVENT_LABELS[only.event]} as the trigger's only event`;
}

export function checkConditionFitsEvents(
  type: AutomationInputBuildCondition["type"],
  events: readonly AutomationEvent[],
) {
  return getConditionEventsIssue(type, events) === null;
}
