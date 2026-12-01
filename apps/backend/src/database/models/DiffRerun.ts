import type { DiffConfig } from "@argos/schemas/diff";
import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import type { JobStatus } from "../util/schemas";
import {
  diffConfigJsonSchema,
  jobModelSchema,
  timestampsSchema,
} from "../util/schemas";
import { Build } from "./Build";

/** One screenshot of a rerun, compared again with the rerun's settings. */
export type DiffRerunSnapshot = {
  /** The screenshot diff of the build, as the API names its snapshots. */
  screenshotDiffId: string;
  name: string;
  /** Whether the build reports it as changed. */
  changedBefore: boolean;
  /**
   * `compared` when both images were compared again, `unavailable` when one
   * is no longer in storage, `too-large` when they take more memory than a
   * rerun allows.
   */
  outcome: "compared" | "unavailable" | "too-large";
  /** Share of the image that differs with the rerun's settings. */
  score: number | null;
  /** What each detector saw, in the order of the settings' detectors. */
  detectors: { reported: boolean; score: number }[] | null;
};

export type DiffRerunResult = {
  /** Screenshots whose files differ from their baseline. */
  total: number;
  /** Those left out once the rerun reached its limit. */
  skipped: number;
  snapshots: DiffRerunSnapshot[];
};

export class DiffRerun extends Model {
  static override tableName = "diff_reruns";

  // A preset is a JSON string, which Postgres rejects unless it is encoded.
  static override get jsonAttributes() {
    return ["diffConfig", "result"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      jobModelSchema,
      {
        type: "object" as const,
        required: ["buildId", "diffConfig"],
        properties: {
          buildId: { type: "string" },
          diffConfig: diffConfigJsonSchema,
          result: { type: ["object", "null"] },
        },
      },
    ],
  };

  static override get relationMappings(): RelationMappings {
    return {
      build: {
        relation: Model.BelongsToOneRelation,
        modelClass: Build,
        join: {
          from: "diff_reruns.buildId",
          to: "builds.id",
        },
      },
    };
  }

  buildId!: string;
  diffConfig!: DiffConfig;
  jobStatus!: JobStatus;
  /** Null until the job completes. */
  result!: DiffRerunResult | null;

  build?: Build;
}
