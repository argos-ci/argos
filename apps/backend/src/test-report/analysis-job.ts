import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { TestRun, TestRunShard, type TestCase } from "@/database/models";
import { createJob } from "@/job-core";
import { chunk } from "@/util/chunk";

import { analyzeTestRun, type AnalyzedExecution } from "./analysis";

const BATCH_SIZE = 1000;

type TestCaseRow = Pick<TestCase, "id" | "kind" | "file" | "variant">;

type ShardExecution = AnalyzedExecution & { testRunShardId: string };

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
    .select<Omit<ShardExecution, "kind" | "file" | "variant">[]>(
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
  const executions = rows.map((row): ShardExecution => {
    const testCase = testCases.get(row.testCaseId);
    invariant(testCase, "An execution refers to a missing test case");
    const { kind, file, variant } = testCase;
    return { ...row, kind, file, variant };
  });
  return Map.groupBy(executions, (execution) => execution.testRunShardId);
}

/**
 * Analyze a complete run. Pushed by `testReportJob`, twice when two shards
 * finish together: running again writes the same values.
 */
export const testRunAnalysisJob = createJob<string>("testRunAnalysis", {
  perform: async (testRunId) => {
    const testRun = await TestRun.query().findById(testRunId);
    // Deleted since, by retention or with its project.
    if (!testRun) {
      return;
    }
    const shards = await TestRunShard.query()
      .where("testRunId", testRun.id)
      .orderBy("index");
    const executionsByShard = await getExecutionsByShard(
      shards.map((shard) => shard.id),
    );
    await testRun.$query().patch(
      analyzeTestRun({
        framework: testRun.framework,
        shards: shards.map((shard) => ({
          durationMs: shard.durationMs,
          balanced: shard.balanced,
          plannedTestCount: shard.plannedTestCount,
          executions: executionsByShard.get(shard.id) ?? [],
        })),
      }),
    );
  },
});
