import {
  AutomationEvent,
  AutomationEvents,
} from "@argos/schemas/automation-event";

import type { ActivitySummary } from "@/automation/types/summary";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { AutomationRule } from "./AutomationRule";
import { Build } from "./Build";
import { BuildReview } from "./BuildReview";
import { TestResolution } from "./TestResolution";

export const AUTOMATION_RUN_CANCEL_REASONS = [
  /** A newer build of the pull request replaced the run's build. */
  "replaced",
  "ruleDeactivated",
  /** The rule was edited and no longer has the step the run waited at. */
  "stepRemoved",
  /** What triggered the run is gone: its build or review was deleted, or its test is no longer regressed. */
  "sourceGone",
] as const;

export type AutomationRunCancelReason =
  (typeof AUTOMATION_RUN_CANCEL_REASONS)[number];

export class AutomationRun extends Model {
  static override tableName = "automation_runs";

  static override get jsonAttributes() {
    return ["visitedNodeIds", "summary"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["automationRuleId", "event"],
        properties: {
          buildId: { type: ["string", "null"] },
          buildReviewId: { type: ["string", "null"] },
          event: {
            type: "string",
            enum: Object.values(AutomationEvents),
          },
          automationRuleId: { type: "string" },
          visitedNodeIds: {
            type: ["array", "null"],
            items: { type: "string" },
          },
          projectEventId: { type: ["string", "null"] },
          testResolutionId: { type: ["string", "null"] },
          waitStepId: { type: ["string", "null"] },
          summary: { type: ["object", "null"] },
          waitUntil: { type: ["string", "null"] },
          cancelReason: {
            type: ["string", "null"],
            enum: [...AUTOMATION_RUN_CANCEL_REASONS, null],
          },
        },
      },
    ],
  };

  automationRuleId!: string;
  event!: AutomationEvent;
  buildId?: string | null;
  buildReviewId?: string | null;
  /**
   * The steps and branch paths (Otherwise included) the run went through, in
   * order. Null for a run from before runs recorded it.
   */
  visitedNodeIds!: string[] | null;
  /**
   * The project event the run was triggered with, which a webhook call sends.
   * Null when recording it failed, for a run from before runs recorded it, and
   * once the retention purge deleted it.
   */
  projectEventId!: string | null;
  /** The resolution that regressed, for a run of `test.regressed`. */
  testResolutionId?: string | null;
  /** The Delay or Wait for review step the run waits at, or was cancelled at. */
  waitStepId?: string | null;
  /** When a waiting run goes on at the latest: null once it went on. */
  waitUntil?: string | null;
  /** Why its wait was cancelled: set, the run stopped there for good. */
  cancelReason?: AutomationRunCancelReason | null;
  /** What a run of a Schedule trigger sends, in place of a build. */
  summary?: ActivitySummary | null;

  static override relationMappings = {
    automationRule: {
      relation: Model.BelongsToOneRelation,
      modelClass: AutomationRule,
      join: {
        from: "automation_runs.automationRuleId",
        to: "automation_rules.id",
      },
    },
    build: {
      relation: Model.BelongsToOneRelation,
      modelClass: Build,
      join: {
        from: "automation_runs.buildId",
        to: "builds.id",
      },
    },
    buildReview: {
      relation: Model.BelongsToOneRelation,
      modelClass: BuildReview,
      join: {
        from: "automation_runs.buildReviewId",
        to: "build_reviews.id",
      },
    },
    testResolution: {
      relation: Model.BelongsToOneRelation,
      modelClass: TestResolution,
      join: {
        from: "automation_runs.testResolutionId",
        to: "test_resolutions.id",
      },
    },
  };

  automationRule?: AutomationRule;
  build?: Build | null;
  buildReview?: BuildReview | null;
  testResolution?: TestResolution | null;
}
