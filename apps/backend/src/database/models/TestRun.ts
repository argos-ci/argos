import type { RelationMappings } from "objection";

import { AUTH_PROJECT_SOURCES, type AuthProjectSource } from "@/auth/payload";
import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Project } from "./Project";
import { TestRunShard } from "./TestRunShard";

const TEST_RUN_STATUSES = [
  /** Some shards have not been ingested yet. */
  "pending",
  /** Every shard has been ingested. */
  "complete",
] as const;

type TestRunStatus = (typeof TEST_RUN_STATUSES)[number];

/**
 * A CI run of a test suite: the reports its shards uploaded, like a build
 * groups the screenshots of its shards.
 */
export class TestRun extends Model {
  static override tableName = "test_runs";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object" as const,
        required: [
          "projectId",
          "name",
          "framework",
          "shardTotal",
          "commit",
          "branch",
          "authSource",
          "status",
        ],
        properties: {
          projectId: { type: "string" },
          name: { type: "string", minLength: 1, maxLength: 255 },
          framework: { type: "string", minLength: 1, maxLength: 255 },
          externalId: { type: ["string", "null"], maxLength: 255 },
          shardTotal: { type: "integer", minimum: 1 },
          commit: { type: "string", pattern: GIT_COMMIT_SHA_REGEX.source },
          branch: { type: "string", maxLength: 255 },
          prNumber: { type: ["integer", "null"] },
          prHeadCommit: {
            anyOf: [
              { type: "null" },
              { type: "string", pattern: GIT_COMMIT_SHA_REGEX.source },
            ],
          },
          ciProvider: { type: ["string", "null"], maxLength: 255 },
          runId: { type: ["string", "null"], maxLength: 255 },
          runAttempt: { type: ["integer", "null"] },
          authSource: { type: "string", enum: [...AUTH_PROJECT_SOURCES] },
          status: { type: "string", enum: [...TEST_RUN_STATUSES] },
          testsCount: { type: "integer" },
          passedCount: { type: "integer" },
          failedCount: { type: "integer" },
          flakyCount: { type: "integer" },
          skippedCount: { type: "integer" },
        },
      },
    ],
  };

  projectId!: string;
  /** Names the suite, so two suites of one CI run don't share a run. */
  name!: string;
  framework!: string;
  /** The parallel nonce its shards share. Null for a run of one shard. */
  externalId!: string | null;
  shardTotal!: number;
  commit!: string;
  branch!: string;
  prNumber!: number | null;
  prHeadCommit!: string | null;
  ciProvider!: string | null;
  runId!: string | null;
  runAttempt!: number | null;
  authSource!: AuthProjectSource;
  status!: TestRunStatus;
  testsCount!: number;
  passedCount!: number;
  failedCount!: number;
  flakyCount!: number;
  skippedCount!: number;

  static override get relationMappings(): RelationMappings {
    return {
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: {
          from: "test_runs.projectId",
          to: "projects.id",
        },
      },
      shards: {
        relation: Model.HasManyRelation,
        modelClass: TestRunShard,
        join: {
          from: "test_runs.id",
          to: "test_run_shards.testRunId",
        },
      },
    };
  }

  project?: Project;
  shards?: TestRunShard[];
}
