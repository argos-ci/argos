import {
  AutomationEvent,
  AutomationEvents,
} from "@argos/schemas/automation-event";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { AutomationRule } from "./AutomationRule";
import { Build } from "./Build";
import { BuildReview } from "./BuildReview";
import { TestResolution } from "./TestResolution";

export class AutomationRun extends Model {
  static override tableName = "automation_runs";

  static override get jsonAttributes() {
    return ["visitedNodeIds"];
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
