import { z } from "zod";

import { AutomationEvents, type AutomationEvent } from "./automation-event.js";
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

const BuildNameConditionSchema = z.object({
  type: z.literal("build-name"),
  value: z.string().nonempty({
    error: "Required",
  }),
});

export type BuildNameCondition = z.output<typeof BuildNameConditionSchema>;

const BuildBranchConditionSchema = z.object({
  type: z.literal("build-branch"),
  value: z.string().nonempty({
    error: "Required",
  }),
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

export const SCREENSHOT_COUNT_STATUSES = [
  "changed",
  "added",
  "removed",
  "failure",
] as const satisfies (keyof BuildStats)[];

export type ScreenshotCountStatus = (typeof SCREENSHOT_COUNT_STATUSES)[number];

const BuildScreenshotCountConditionSchema = z.object({
  type: z.literal("build-screenshot-count"),
  status: z.enum(SCREENSHOT_COUNT_STATUSES).meta({
    description: "The screenshots counted, by how they compare.",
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
] as const;

/** Every condition, on the build or on its review. */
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
 * Whether a condition can be tested on every event of a trigger: a review
 * condition needs a review, which only `build.reviewed` carries.
 */
export function checkConditionFitsEvents(
  type: AutomationInputBuildCondition["type"],
  events: readonly AutomationEvent[],
) {
  if (type !== "review-state" && type !== "review-by") {
    return true;
  }
  return (
    events.length > 0 &&
    events.every((event) => event === AutomationEvents.BuildReviewed)
  );
}
