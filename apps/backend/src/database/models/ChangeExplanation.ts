import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { ChangeExplanationDiff } from "./ChangeExplanationDiff";

/** What needs the reviewer's attention comes first. */
export const CHANGE_EXPLANATION_VERDICTS = [
  "unexpected",
  "unsure",
  "expected",
] as const;

export type ChangeExplanationVerdict =
  (typeof CHANGE_EXPLANATION_VERDICTS)[number];

/** A reason is read beside a diff, so it stays a few sentences long. */
export const CHANGE_EXPLANATION_REASON_MAX_LENGTH = 1000;

/**
 * Why some changes of a build happened, for the person reviewing them. It is
 * evidence and never a decision: it counts in no build status.
 */
export class ChangeExplanation extends Model {
  static override tableName = "change_explanations";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["buildId", "userId", "verdict", "reason"],
        properties: {
          buildId: { type: "string" },
          userId: { type: "string" },
          agent: { type: ["string", "null"] },
          verdict: {
            type: "string",
            enum: [...CHANGE_EXPLANATION_VERDICTS],
          },
          reason: {
            type: "string",
            minLength: 1,
            maxLength: CHANGE_EXPLANATION_REASON_MAX_LENGTH,
          },
        },
      },
    ],
  };

  buildId!: string;
  /** The user who wrote it, or whose credentials the agent used. */
  userId!: string;
  /**
   * The coding agent that wrote it on the user's behalf: an id from
   * `src/agent/registry.ts`, or `unknown` for one we can't name. Null when the
   * user wrote it directly.
   */
  agent!: string | null;
  verdict!: ChangeExplanationVerdict;
  /** Plain text. */
  reason!: string;

  static override get relationMappings(): RelationMappings {
    return {
      explainedDiffs: {
        relation: Model.HasManyRelation,
        modelClass: ChangeExplanationDiff,
        join: {
          from: "change_explanations.id",
          to: "change_explanation_diffs.changeExplanationId",
        },
      },
    };
  }

  explainedDiffs?: ChangeExplanationDiff[];
}
