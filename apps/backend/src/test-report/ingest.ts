import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex, WithGraphModel } from "objection";

import { knex, transaction } from "@/database";
import type { TestRunShard } from "@/database/models";
import { chunk } from "@/util/chunk";

import type { CtrfReport } from "./ctrf";
import {
  clampDurationMs,
  getFileOutcome,
  normalizeTestReport,
  TEST_CASE_OUTCOMES,
  type TestCaseExecutionInput,
  type TestCaseOutcome,
} from "./normalize";
import { ensureTestReportPartitions, getStatsDay } from "./partition";
import { addTestResultUsage, isTestResult } from "./usage";

const BATCH_SIZE = 1000;

/** Compare bigint ids without parsing them: a longer id is a larger one. */
function compareIds(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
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
  const byKey = new Map(
    input.executions.map((execution) => [execution.key, execution]),
  );
  const ids = new Map<string, string>();
  const selectIds = async (keys: string[]) => {
    for (const batch of chunk(keys, BATCH_SIZE)) {
      const rows: { id: string; key: string }[] = await knex("test_cases")
        .select("id", "key")
        .where("projectId", input.projectId)
        .whereIn("key", batch);
      for (const row of rows) {
        ids.set(row.key, row.id);
      }
    }
  };

  // Most tests already exist: read them rather than insert into conflicts.
  await selectIds(Array.from(byKey.keys()));
  // In key order, so two reports inserting the same new keys take their
  // locks in the same order and can't deadlock.
  const missing = Array.from(byKey.keys())
    .filter((key) => !ids.has(key))
    .sort();
  const now = new Date().toISOString();
  for (const batch of chunk(missing, BATCH_SIZE)) {
    const rows: { id: string; key: string }[] = await knex("test_cases")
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
      .ignore()
      .returning(["id", "key"]);
    for (const row of rows) {
      ids.set(row.key, row.id);
    }
  }
  // Keys another report inserted between the read and the insert.
  await selectIds(missing.filter((key) => !ids.has(key)));
  return ids;
}

/**
 * Remember which suite ran these tests, for Test insights to filter on it.
 * Outside the ingest transaction, like the test cases.
 */
async function addTestCasesToSuite(input: {
  projectId: string;
  suite: string;
  testCaseIds: string[];
}): Promise<void> {
  await knex.raw(
    `
    INSERT INTO test_case_suites ("projectId", suite, "testCaseId")
    SELECT :projectId, :suite, unnest(:testCaseIds::bigint[])
    ON CONFLICT DO NOTHING
    `,
    // In id order, for the same reason as the test cases.
    { ...input, testCaseIds: input.testCaseIds.toSorted(compareIds) },
  );
}

/** A row of `test_case_executions`. */
type ExecutionRow = Pick<
  TestCaseExecutionInput,
  "repeatIndex" | "outcome" | "attempts" | "durationMs"
> & {
  createdAt: Date;
  testRunShardId: string;
  testCaseId: string;
};

type DailyStats = Record<TestCaseOutcome, number> & {
  testCaseId: string;
  date: string;
  durationSumMs: number;
  durationCount: number;
  durationMaxMs: number;
};

const SUMMED_STATS = [
  ...TEST_CASE_OUTCOMES,
  "durationSumMs",
  "durationCount",
] as const satisfies (keyof DailyStats)[];

/** An execution to add to the stats of its day, or to take back from them. */
type StatsChange = { execution: ExecutionRow; sign: 1 | -1 };

function aggregateDailyStats(changes: StatsChange[]): DailyStats[] {
  const byTestCaseDay = new Map<string, DailyStats>();
  for (const { execution, sign } of changes) {
    const { testCaseId } = execution;
    const date = getStatsDay(execution.createdAt);
    const key = `${testCaseId}:${date}`;
    let stats = byTestCaseDay.get(key);
    if (!stats) {
      stats = {
        testCaseId,
        date,
        passed: 0,
        failed: 0,
        flaky: 0,
        skipped: 0,
        durationSumMs: 0,
        durationCount: 0,
        durationMaxMs: 0,
      };
      byTestCaseDay.set(key, stats);
    }
    stats[execution.outcome] += sign;
    if (execution.outcome === "passed" && execution.attempts === 1) {
      stats.durationSumMs += sign * execution.durationMs;
      stats.durationCount += sign;
      stats.durationMaxMs = Math.max(
        stats.durationMaxMs,
        sign * execution.durationMs,
      );
    }
  }
  // In id order, for the same reason as the test cases.
  return Array.from(byTestCaseDay.values()).sort(
    (a, b) =>
      compareIds(a.testCaseId, b.testCaseId) || (a.date < b.date ? -1 : 1),
  );
}

async function addDailyStats(
  trx: TransactionOrKnex,
  changes: StatsChange[],
): Promise<void> {
  for (const batch of chunk(aggregateDailyStats(changes), BATCH_SIZE)) {
    await trx("test_case_daily_stats")
      .insert(batch)
      .onConflict(["testCaseId", "date"])
      .merge({
        ...Object.fromEntries(
          SUMMED_STATS.map((column) => [
            column,
            trx.raw(`test_case_daily_stats.?? + excluded.??`, [column, column]),
          ]),
        ),
        durationMaxMs: trx.raw(
          `greatest(test_case_daily_stats."durationMaxMs", excluded."durationMaxMs")`,
        ),
      });
  }
}

async function addTestExecutions(
  trx: TransactionOrKnex,
  rows: ExecutionRow[],
): Promise<void> {
  for (const batch of chunk(rows, BATCH_SIZE)) {
    await trx("test_case_executions").insert(batch);
  }
  await addDailyStats(
    trx,
    rows.map((execution) => ({ execution, sign: 1 })),
  );
}

/**
 * Store the files of a shard, each once per run: shards can split the tests of
 * a file, and its duration is what they all took. The part of a file another
 * shard reported first gets this one's added, in its row and in its day's
 * stats.
 *
 * Needs the lock of the run, for shards reporting at once to see each other.
 */
async function addFileExecutions(
  trx: TransactionOrKnex,
  testRun: { id: string; shardTotal: number },
  rows: ExecutionRow[],
): Promise<void> {
  const reported = new Map<string, ExecutionRow>();
  if (testRun.shardTotal > 1) {
    for (const batch of chunk(rows, BATCH_SIZE)) {
      const parts: ExecutionRow[] = await trx(
        "test_case_executions as executions",
      )
        .join(
          "test_run_shards as shards",
          "shards.id",
          "executions.testRunShardId",
        )
        .where("shards.testRunId", testRun.id)
        .whereIn(
          "executions.testCaseId",
          batch.map((row) => row.testCaseId),
        )
        .select("executions.*");
      for (const part of parts) {
        reported.set(part.testCaseId, part);
      }
    }
  }

  const changes: StatsChange[] = [];
  const merged = rows.map((row) => {
    const part = reported.get(row.testCaseId);
    if (!part) {
      changes.push({ execution: row, sign: 1 });
      return row;
    }
    const whole = {
      ...part,
      outcome: getFileOutcome([part.outcome, row.outcome]),
      durationMs: clampDurationMs(part.durationMs + row.durationMs),
    };
    changes.push({ execution: part, sign: -1 }, { execution: whole, sign: 1 });
    return whole;
  });
  for (const batch of chunk(merged, BATCH_SIZE)) {
    await trx("test_case_executions")
      .insert(batch)
      .onConflict(["testRunShardId", "testCaseId", "repeatIndex", "createdAt"])
      .merge(["outcome", "durationMs"]);
  }
  await addDailyStats(trx, changes);
}

/**
 * Order the shards of a run until the transaction ends: the statements after
 * this one see what every shard that took the lock before wrote.
 */
async function lockTestRun(
  trx: TransactionOrKnex,
  testRunId: string,
): Promise<void> {
  await trx("test_runs").where("id", testRunId).forUpdate().select("id");
}

/**
 * Complete the run when this was its last shard. Needs the lock of the run, to
 * count the shards that reported at once.
 */
async function completeRunIfLastShard(
  trx: TransactionOrKnex,
  testRun: { id: string; shardTotal: number },
): Promise<void> {
  const ingested = await trx("test_run_shards")
    .where("testRunId", testRun.id)
    .whereNotNull("ingestedAt")
    .count({ count: "*" })
    .first();
  invariant(ingested, "A count query returned no row");
  if (Number(ingested.count) >= testRun.shardTotal) {
    await trx("test_runs")
      .where("id", testRun.id)
      .update({ status: "complete", updatedAt: new Date().toISOString() });
  }
}

/**
 * Store what a shard's report holds: its tests, their executions, the day's
 * stats, the counts of the shard and its project's test results.
 *
 * Idempotent: the transaction starts by setting `ingestedAt`, and does nothing
 * when it was set already, so a retried job never counts a report twice.
 */
export async function ingestTestReport(
  shard: WithGraphModel<TestRunShard, "testRun">,
  report: CtrfReport,
): Promise<void> {
  const { testRun } = shard;
  const { executions, ...shardValues } = normalizeTestReport(report);
  // Executions are dated by the shard, so a retry lands in the same partition
  // and the same day.
  const createdAt = new Date(shard.createdAt);
  const counts = Object.fromEntries(
    TEST_CASE_OUTCOMES.map((outcome) => [
      `${outcome}Count`,
      executions.filter(
        (execution) =>
          execution.kind === "test" && execution.outcome === outcome,
      ).length,
    ]),
  );
  const testResults = executions.filter(isTestResult);
  const testDurationMs = clampDurationMs(
    testResults.reduce((total, execution) => total + execution.durationMs, 0),
  );

  await ensureTestReportPartitions(createdAt);
  const testCaseIds = await upsertTestCases({
    projectId: testRun.projectId,
    executions,
  });
  await addTestCasesToSuite({
    projectId: testRun.projectId,
    suite: testRun.name,
    testCaseIds: Array.from(testCaseIds.values()),
  });
  const getRows = (kind: TestCaseExecutionInput["kind"]): ExecutionRow[] =>
    executions
      .filter((execution) => execution.kind === kind)
      .map((execution) => {
        const testCaseId = testCaseIds.get(execution.key);
        invariant(testCaseId, "Every test case was just upserted");
        return {
          createdAt,
          testRunShardId: shard.id,
          testCaseId,
          repeatIndex: execution.repeatIndex,
          outcome: execution.outcome,
          attempts: execution.attempts,
          durationMs: execution.durationMs,
        };
      });

  await transaction(async (trx) => {
    const claimed = await trx("test_run_shards")
      .where("id", shard.id)
      .whereNull("ingestedAt")
      .update({
        ingestedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...shardValues,
        ...counts,
        testDurationMs,
      });
    if (claimed === 0) {
      return;
    }

    // Locked after the tests, the bulk of a report, for the other shards of the
    // run to wait less.
    await addTestExecutions(trx, getRows("test"));
    await lockTestRun(trx, testRun.id);
    await addFileExecutions(trx, testRun, getRows("file"));
    await completeRunIfLastShard(trx, testRun);
    // Last, as every run of the project adds to this row: it stays locked
    // until the commit.
    await addTestResultUsage(trx, {
      projectId: testRun.projectId,
      date: getStatsDay(createdAt),
      framework: testRun.framework,
      testResultCount: testResults.length,
      testDurationMs,
    });
  });
}
