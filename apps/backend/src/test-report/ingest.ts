import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";

import { knex, transaction } from "@/database";
import type { TestRun, TestRunShard } from "@/database/models";
import { chunk } from "@/util/chunk";

import type { TestCaseExecutionInput, TestCaseOutcome } from "./normalize";
import { ensureExecutionPartition } from "./partition";

const BATCH_SIZE = 1000;

type Counts = Record<`${TestCaseOutcome}Count` | "testsCount", number>;

function countTests(executions: TestCaseExecutionInput[]): Counts {
  const counts: Counts = {
    testsCount: 0,
    passedCount: 0,
    failedCount: 0,
    flakyCount: 0,
    skippedCount: 0,
  };
  for (const execution of executions) {
    if (execution.kind === "test") {
      counts.testsCount += 1;
      counts[`${execution.outcome}Count`] += 1;
    }
  }
  return counts;
}

/**
 * The id of the test case of each key, created when it's new. Outside the
 * ingest transaction: a test case is only a name, right whatever happens to
 * the report that brought it.
 */
async function upsertTestCases(input: {
  projectId: string;
  executions: TestCaseExecutionInput[];
}): Promise<Map<string, string>> {
  const now = new Date().toISOString();
  const byKey = new Map(
    input.executions.map((execution) => [execution.key, execution]),
  );
  // In key order, so two reports inserting the same new keys take their
  // locks in the same order and can't deadlock.
  const keys = Array.from(byKey.keys()).sort();
  const ids = new Map<string, string>();
  for (const batch of chunk(keys, BATCH_SIZE)) {
    await knex("test_cases")
      .insert(
        batch.map((key) => {
          const execution = byKey.get(key);
          invariant(execution, "A key comes from an execution");
          return {
            createdAt: now,
            updatedAt: now,
            projectId: input.projectId,
            key,
            kind: execution.kind,
            file: execution.file,
            // The driver sends an array as a Postgres array, not as JSON.
            titlePath: JSON.stringify(execution.titlePath),
            variant: execution.variant,
          };
        }),
      )
      .onConflict(["projectId", "key"])
      .ignore();
    const rows: { id: string; key: string }[] = await knex("test_cases")
      .select("id", "key")
      .where("projectId", input.projectId)
      .whereIn("key", batch);
    for (const row of rows) {
      ids.set(row.key, row.id);
    }
  }
  return ids;
}

type DailyStats = {
  testCaseId: string;
  runs: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  durationSumMs: number;
  durationCount: number;
  durationMaxMs: number;
};

function aggregateDailyStats(
  executions: { testCaseId: string; execution: TestCaseExecutionInput }[],
): DailyStats[] {
  const byTestCase = new Map<string, DailyStats>();
  for (const { testCaseId, execution } of executions) {
    let stats = byTestCase.get(testCaseId);
    if (!stats) {
      stats = {
        testCaseId,
        runs: 0,
        passed: 0,
        failed: 0,
        flaky: 0,
        skipped: 0,
        durationSumMs: 0,
        durationCount: 0,
        durationMaxMs: 0,
      };
      byTestCase.set(testCaseId, stats);
    }
    stats.runs += 1;
    stats[execution.outcome] += 1;
    if (execution.outcome === "passed" && execution.attempts === 1) {
      stats.durationSumMs += execution.durationMs;
      stats.durationCount += 1;
      stats.durationMaxMs = Math.max(stats.durationMaxMs, execution.durationMs);
    }
  }
  // In id order, for the same reason as the test cases.
  return Array.from(byTestCase.values()).sort((a, b) =>
    BigInt(a.testCaseId) < BigInt(b.testCaseId) ? -1 : 1,
  );
}

async function addDailyStats(
  trx: TransactionOrKnex,
  date: string,
  stats: DailyStats[],
): Promise<void> {
  for (const batch of chunk(stats, BATCH_SIZE)) {
    await trx("test_case_daily_stats")
      .insert(batch.map((row) => ({ ...row, date })))
      .onConflict(["testCaseId", "date"])
      .merge({
        runs: trx.raw(`test_case_daily_stats.runs + excluded.runs`),
        passed: trx.raw(`test_case_daily_stats.passed + excluded.passed`),
        failed: trx.raw(`test_case_daily_stats.failed + excluded.failed`),
        flaky: trx.raw(`test_case_daily_stats.flaky + excluded.flaky`),
        skipped: trx.raw(`test_case_daily_stats.skipped + excluded.skipped`),
        durationSumMs: trx.raw(
          `test_case_daily_stats."durationSumMs" + excluded."durationSumMs"`,
        ),
        durationCount: trx.raw(
          `test_case_daily_stats."durationCount" + excluded."durationCount"`,
        ),
        durationMaxMs: trx.raw(
          `greatest(test_case_daily_stats."durationMaxMs", excluded."durationMaxMs")`,
        ),
      });
  }
}

/**
 * Add a shard's counts to its run, and complete the run when it was the last
 * shard. The row lock orders the shards of a run: the count of ingested
 * shards, a statement later, sees every shard that took the lock before.
 */
async function addShardToRun(
  trx: TransactionOrKnex,
  testRun: TestRun,
  counts: Counts,
): Promise<void> {
  await trx("test_runs").where("id", testRun.id).forUpdate().select("id");
  const ingested = await trx("test_run_shards")
    .where("testRunId", testRun.id)
    .whereNotNull("ingestedAt")
    .count({ count: "*" })
    .first();
  invariant(ingested, "A count query returned no row");
  const complete = Number(ingested.count) >= testRun.shardTotal;
  await trx("test_runs")
    .where("id", testRun.id)
    .update({
      updatedAt: new Date().toISOString(),
      ...(complete ? { status: "complete" } : {}),
      ...Object.fromEntries(
        Object.entries(counts).map(([column, value]) => [
          column,
          trx.raw(`?? + ?`, [column, value]),
        ]),
      ),
    });
}

/**
 * Store what a shard's report holds: its tests, their executions, the day's
 * stats, and the counts of the shard and its run.
 *
 * Idempotent: the transaction starts by setting `ingestedAt`, and does nothing
 * when it was set already, so a retried job never counts a report twice.
 */
export async function ingestTestReport(input: {
  shard: TestRunShard;
  testRun: TestRun;
  executions: TestCaseExecutionInput[];
  startedAt: string | null;
  durationMs: number | null;
  frameworkVersion: string | null;
}): Promise<void> {
  const { shard, testRun, executions } = input;
  // Executions are dated by the shard, so a retry lands in the same partition
  // and the same day.
  const createdAt = new Date(shard.createdAt);
  const date = createdAt.toISOString().slice(0, 10);
  const counts = countTests(executions);

  await ensureExecutionPartition(createdAt);
  const testCaseIds = await upsertTestCases({
    projectId: testRun.projectId,
    executions,
  });
  const rows = executions.map((execution) => {
    const testCaseId = testCaseIds.get(execution.key);
    invariant(testCaseId, "Every test case was just upserted");
    return { testCaseId, execution };
  });

  await transaction(async (trx) => {
    const claimed = await trx("test_run_shards")
      .where("id", shard.id)
      .whereNull("ingestedAt")
      .update({
        ingestedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        startedAt: input.startedAt,
        durationMs: input.durationMs,
        frameworkVersion: input.frameworkVersion,
        ...counts,
      });
    if (claimed === 0) {
      return;
    }

    for (const batch of chunk(rows, BATCH_SIZE)) {
      await trx("test_case_executions").insert(
        batch.map(({ testCaseId, execution }) => ({
          createdAt: createdAt.toISOString(),
          testRunShardId: shard.id,
          testCaseId,
          repeatIndex: execution.repeatIndex,
          outcome: execution.outcome,
          attempts: execution.attempts,
          durationMs: execution.durationMs,
        })),
      );
    }

    await addDailyStats(trx, date, aggregateDailyStats(rows));
    await addShardToRun(trx, testRun, counts);
  });
}
