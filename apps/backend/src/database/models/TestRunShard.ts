import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import type { JobStatus } from "../util/schemas";
import { jobModelSchema, timestampsSchema } from "../util/schemas";
import { TestRun } from "./TestRun";

/**
 * The report one shard of a {@link TestRun} uploaded. The file itself is in
 * the test reports bucket; the ingest job reads it into `test_cases`,
 * `test_case_executions` and `test_case_daily_stats`.
 */
export class TestRunShard extends Model {
  static override tableName = "test_run_shards";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      jobModelSchema,
      {
        type: "object" as const,
        required: ["testRunId", "index", "sha256", "sizeBytes", "specVersion"],
        properties: {
          testRunId: { type: "string" },
          index: { type: "integer", minimum: 1 },
          sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
          sizeBytes: { type: "integer", minimum: 1 },
          specVersion: { type: "string", maxLength: 32 },
          finalizedAt: { type: ["string", "null"] },
          ingestedAt: { type: ["string", "null"] },
          startedAt: { type: ["string", "null"] },
          durationMs: { type: ["integer", "null"], minimum: 0 },
          frameworkVersion: { type: ["string", "null"], maxLength: 255 },
          testsCount: { type: "integer" },
          passedCount: { type: "integer" },
          failedCount: { type: "integer" },
          flakyCount: { type: "integer" },
          skippedCount: { type: "integer" },
        },
      },
    ],
  };

  testRunId!: string;
  /** 1-based, as `--shard` counts. */
  index!: number;
  /** SHA-256 of the gzipped report, which S3 checks on upload. */
  sha256!: string;
  sizeBytes!: number;
  /** The CTRF version the report declared when it was created. */
  specVersion!: string;
  jobStatus!: JobStatus;
  /** When the uploader said the file was in place, and the job was queued. */
  finalizedAt!: string | null;
  /** When the ingest committed. Set once, so a retried job counts nothing twice. */
  ingestedAt!: string | null;
  startedAt!: string | null;
  durationMs!: number | null;
  frameworkVersion!: string | null;
  testsCount!: number;
  passedCount!: number;
  failedCount!: number;
  flakyCount!: number;
  skippedCount!: number;

  static override get relationMappings(): RelationMappings {
    return {
      testRun: {
        relation: Model.BelongsToOneRelation,
        modelClass: TestRun,
        join: {
          from: "test_run_shards.testRunId",
          to: "test_runs.id",
        },
      },
    };
  }

  testRun?: TestRun;
}
