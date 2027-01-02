import { Model } from "objection";

/** A diff of the build that a {@link ChangeExplanation} covers. */
export class ChangeExplanationDiff extends Model {
  static override tableName = "change_explanation_diffs";

  static override get idColumn() {
    return ["changeExplanationId", "screenshotDiffId"];
  }

  static override jsonSchema = {
    type: "object",
    required: ["changeExplanationId", "screenshotDiffId"],
    properties: {
      changeExplanationId: { type: "string" },
      screenshotDiffId: { type: "string" },
    },
  };

  changeExplanationId!: string;
  screenshotDiffId!: string;
}
