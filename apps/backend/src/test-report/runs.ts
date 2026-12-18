import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import type { TestRunBalancing } from "@/database/models";

import { getFastestShardSql } from "./analysis";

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
  shardCount: number;
  durationMs: number | null;
  fastestShardMs: number | null;
  balancing: TestRunBalancing | null;
  balancingSavingMs: number | null;
  duplicateTestCount: number | null;
  unrunTestCount: number | null;
};

/**
 * Every run, those the medians of the insights leave out included: a stopped
 * run is what a caller looks for when a suite slows down.
 */
export async function listTestRuns(input: {
  projectId: string;
  suite?: string | undefined;
  branch?: string | undefined;
  after: number;
  first: number;
}): Promise<{ total: number; results: TestRunItem[] }> {
  const { projectId, suite, branch, after, first } = input;
  const query = knex("test_runs").where("projectId", projectId);
  if (suite !== undefined) {
    query.where("name", suite);
  }
  if (branch !== undefined) {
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
        "shardTotal as shardCount",
        "durationMs",
        // A shard whose report gives no duration leaves the run without one,
        // and the fastest of the others is not the run's.
        knex.raw(
          `CASE WHEN "durationMs" IS NOT NULL THEN ${getFastestShardSql("test_runs.id")} END AS "fastestShardMs"`,
        ),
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
