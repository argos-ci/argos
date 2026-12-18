import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import type { TestRunBalancing } from "@/database/models";

type TestRunItem = {
  id: string;
  createdAt: Date;
  suite: string;
  framework: string;
  commit: string;
  branch: string;
  prNumber: number | null;
  ciProvider: string | null;
  runId: string | null;
  runAttempt: number | null;
  shardTotal: number;
  durationMs: number | null;
  fastestShardMs: number | null;
  balancing: TestRunBalancing | null;
  balancingSavingMs: number | null;
  duplicateTestCount: number | null;
  unrunTestCount: number | null;
};

/**
 * The runs of a project, the latest first, of one suite or branch when asked
 * for. Every run, unlike the medians of the insights: those it leaves out are
 * what a caller looks for when a suite slows down.
 */
export async function listTestRuns(input: {
  projectId: string;
  suite: string | null;
  branch: string | null;
  after: number;
  first: number;
}): Promise<{ total: number; results: TestRunItem[] }> {
  const { projectId, suite, branch, after, first } = input;
  const query = knex("test_runs").where("projectId", projectId);
  if (suite !== null) {
    query.where("name", suite);
  }
  if (branch !== null) {
    query.where("branch", branch);
  }
  const [count, results] = await Promise.all([
    query.clone().count({ count: "*" }).first(),
    query
      .clone()
      .select<TestRunItem[]>(
        "id",
        "createdAt",
        "name as suite",
        "framework",
        "commit",
        "branch",
        "prNumber",
        "ciProvider",
        "runId",
        "runAttempt",
        "shardTotal",
        "durationMs",
        // A shard whose report gives no duration leaves the run without one,
        // and the fastest of the others is not the run's.
        knex.raw(`
          CASE WHEN test_runs."durationMs" IS NOT NULL THEN (
            SELECT min(test_run_shards."durationMs")
            FROM test_run_shards
            WHERE test_run_shards."testRunId" = test_runs.id
          ) END AS "fastestShardMs"
        `),
        "balancing",
        "balancingSavingMs",
        "duplicateTestCount",
        "unrunTestCount",
      )
      .orderBy([
        { column: "createdAt", order: "desc" },
        { column: "id", order: "desc" },
      ])
      .limit(first)
      .offset(after),
  ]);
  invariant(count, "A count query returned no row");
  return { total: Number(count.count), results };
}
