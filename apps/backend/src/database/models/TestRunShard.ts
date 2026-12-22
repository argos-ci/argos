import type { RelationMappings } from "objection";

import { SHA256_REGEX } from "@/util/validation";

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
        required: ["testRunId", "index", "sha256"],
        properties: {
          testRunId: { type: "string" },
          index: { type: "integer", minimum: 1 },
          sha256: { type: "string", pattern: SHA256_REGEX.source },
          finalizedAt: { type: ["string", "null"] },
          ingestedAt: { type: ["string", "null"] },
          startedAt: { type: ["string", "null"] },
          durationMs: { type: ["integer", "null"], minimum: 0 },
          frameworkVersion: { type: ["string", "null"], maxLength: 255 },
          passedCount: { type: "integer" },
          failedCount: { type: "integer" },
          flakyCount: { type: "integer" },
          skippedCount: { type: "integer" },
          balanced: { type: "boolean" },
          plannedTestCount: { type: ["integer", "null"] },
          testDurationMs: { type: ["integer", "null"], minimum: 0 },
        },
      },
    ],
  };

  testRunId!: string;
  /** 1-based, as `--shard` counts. */
  index!: number;
  /** Of the gzipped report: see `getReportKey`. */
  sha256!: string;
  jobStatus!: JobStatus;
  /** When the uploader said the file was in place, and the job was queued. */
  finalizedAt!: string | null;
  /** When the ingest committed. Set once, so a retried job counts nothing twice. */
  ingestedAt!: string | null;
  startedAt!: string | null;
  durationMs!: number | null;
  frameworkVersion!: string | null;
  /** Of the shard's tests, not its files. */
  passedCount!: number;
  failedCount!: number;
  flakyCount!: number;
  skippedCount!: number;
  /** Whether it ran the tests Argos durations gave it. */
  balanced!: boolean;
  /** The tests it set out to run. Null when the report doesn't say. */
  plannedTestCount!: number | null;
  /**
   * What its test results took, retries included: see `getTestResultTotals`.
   * Null until ingested, and on shards ingested before it was counted.
   */
  testDurationMs!: number | null;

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
