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

export const TEST_RUN_BALANCINGS = [
  /** Every shard ran the tests Argos durations gave it. */
  "on",
  /** The runner sharded the tests itself. */
  "off",
  /**
   * Some of each: the shards split the tests two ways, so some tests may have
   * run twice and others not at all.
   */
  "mixed",
] as const;

export type TestRunBalancing = (typeof TEST_RUN_BALANCINGS)[number];

const TEST_RUN_BILLING_VERDICTS = [
  "billable",
  /** Free: its shards didn't all run the tests Argos gave them. */
  "not_balanced",
  /** Free: too few runs of its suite balanced before it to judge the gain. */
  "first_runs",
  /** Free: balancing doesn't speed its suite up enough. */
  "low_gain",
] as const;

export type TestRunBillingVerdict = (typeof TEST_RUN_BILLING_VERDICTS)[number];

export type FreeTestMinutesReason = Exclude<TestRunBillingVerdict, "billable">;

/** What the tests of a shard take, on a machine of the usual speed. */
export type ShardSplit = {
  /** The tests Argos gave it, or would have. */
  balancedMs: number;
  /** The tests the runner gave it, or would have. */
  unbalancedMs: number;
};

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
          balancing: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...TEST_RUN_BALANCINGS] },
            ],
          },
          durationMs: { type: ["integer", "null"] },
          balancingSavingMs: { type: ["integer", "null"] },
          duplicateTestCount: { type: ["integer", "null"] },
          unrunTestCount: { type: ["integer", "null"] },
          billingVerdict: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...TEST_RUN_BILLING_VERDICTS] },
            ],
          },
          shardSplits: {
            type: ["array", "null"],
            items: {
              type: "object",
              required: ["balancedMs", "unbalancedMs"],
              properties: {
                balancedMs: { type: "integer" },
                unbalancedMs: { type: "integer" },
              },
            },
          },
        },
      },
    ],
  };

  static override get jsonAttributes() {
    return ["shardSplits"];
  }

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
  /**
   * Null until the run is complete and analyzed (`src/test-report/analysis.ts`),
   * as is everything below.
   */
  balancing!: TestRunBalancing | null;
  /** Its slowest shard's. Null when a shard's report doesn't give its own. */
  durationMs!: number | null;
  /**
   * An estimate of the time balancing saved a run that balanced, or would have
   * saved one that didn't. Negative when it cost time. Null when the shards
   * didn't run each test once, when the tests ran in no other run, or when the
   * runner isn't one Argos balances.
   */
  balancingSavingMs!: number | null;
  /** Tests several shards ran, leaving out setup projects, which all do. */
  duplicateTestCount!: number | null;
  /**
   * Tests a shard planned and didn't run, as when the run was stopped. Null
   * when the reports don't say what they planned.
   */
  unrunTestCount!: number | null;
  /** In the order of its shards. Null when `balancingSavingMs` is. */
  shardSplits!: ShardSplit[] | null;
  /**
   * Set once, by the first analysis (`src/test-report/billing.ts`). Null on a
   * run that started before test minutes were counted.
   */
  billingVerdict!: TestRunBillingVerdict | null;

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
