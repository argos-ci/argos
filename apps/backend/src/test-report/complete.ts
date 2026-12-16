import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { TestRun, TestRunShard, type TestCase } from "@/database/models";
import { chunk } from "@/util/chunk";

import { analyzeTestRun, type AnalyzedExecution } from "./analysis";

const BATCH_SIZE = 1000;

type ExecutionRow = Omit<AnalyzedExecution, "kind" | "file" | "variant"> & {
  testRunShardId: string;
};

type TestCaseRow = Pick<TestCase, "id" | "kind" | "file" | "variant">;

/**
 * The executions of each shard. The test cases are looked up by id rather than
 * joined: Postgres plans the join of a large run as a scan of every project's
 * test cases.
 */
async function getExecutionsByShard(
  shardIds: string[],
): Promise<Map<string, AnalyzedExecution[]>> {
  const rows = await knex("test_case_executions")
    .whereIn("testRunShardId", shardIds)
    .orderBy(["testCaseId", "repeatIndex"])
    .select<ExecutionRow[]>(
      "testRunShardId",
      "testCaseId",
      "repeatIndex",
      "outcome",
      "durationMs",
    );
  const testCaseIds = new Set(rows.map((row) => row.testCaseId));
  const testCases = new Map<string, TestCaseRow>();
  for (const batch of chunk(Array.from(testCaseIds), BATCH_SIZE)) {
    const batchRows = await knex("test_cases")
      .whereIn("id", batch)
      .select<TestCaseRow[]>("id", "kind", "file", "variant");
    for (const row of batchRows) {
      testCases.set(row.id, row);
    }
  }
  const executionsByShard = new Map<string, AnalyzedExecution[]>(
    shardIds.map((id) => [id, []]),
  );
  for (const { testRunShardId, ...execution } of rows) {
    const testCase = testCases.get(execution.testCaseId);
    invariant(testCase, "An execution refers to a missing test case");
    const { kind, file, variant } = testCase;
    executionsByShard
      .get(testRunShardId)
      ?.push({ ...execution, kind, file, variant });
  }
  return executionsByShard;
}

/**
 * Analyze a run and mark it complete once its last shard is ingested. Called
 * after each ingest commits, so the last to commit sees every shard. Two that
 * commit together may both complete the run: they write the same values.
 */
export async function completeTestRunIfLastShard(
  testRun: Pick<TestRun, "id" | "framework" | "shardTotal">,
): Promise<void> {
  const shards = await TestRunShard.query()
    .where("testRunId", testRun.id)
    .whereNotNull("ingestedAt")
    .orderBy("index");
  if (shards.length < testRun.shardTotal) {
    return;
  }
  const executionsByShard = await getExecutionsByShard(
    shards.map((shard) => shard.id),
  );
  const analysis = analyzeTestRun({
    framework: testRun.framework,
    shards: shards.map((shard) => ({
      durationMs: shard.durationMs,
      balanced: shard.balanced,
      plannedTestCount: shard.plannedTestCount,
      executions: executionsByShard.get(shard.id) ?? [],
    })),
  });
  await TestRun.query()
    .findById(testRun.id)
    .patch({ status: "complete", ...analysis });
}
