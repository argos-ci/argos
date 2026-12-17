import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex, WithGraphModel } from "objection";

import { knex, transaction } from "@/database";
import type { TestRunShard } from "@/database/models";
import { chunk } from "@/util/chunk";

import type { CtrfReport } from "./ctrf";
import {
  normalizeTestReport,
  type TestCaseExecutionInput,
  type TestCaseOutcome,
} from "./normalize";
import { ensureTestReportPartitions, getStatsDay } from "./partition";

const BATCH_SIZE = 1000;

const OUTCOMES: readonly TestCaseOutcome[] = [
  "passed",
  "failed",
  "flaky",
  "skipped",
];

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

type DailyStats = Record<TestCaseOutcome, number> & {
  testCaseId: string;
  durationSumMs: number;
  durationCount: number;
  durationMaxMs: number;
};

const SUMMED_STATS = [
  ...OUTCOMES,
  "durationSumMs",
  "durationCount",
] as const satisfies (keyof DailyStats)[];

function aggregateDailyStats(
  executions: { testCaseId: string; execution: TestCaseExecutionInput }[],
): DailyStats[] {
  const byTestCase = new Map<string, DailyStats>();
  for (const { testCaseId, execution } of executions) {
    let stats = byTestCase.get(testCaseId);
    if (!stats) {
      stats = {
        testCaseId,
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
    stats[execution.outcome] += 1;
    if (execution.outcome === "passed" && execution.attempts === 1) {
      stats.durationSumMs += execution.durationMs;
      stats.durationCount += 1;
      stats.durationMaxMs = Math.max(stats.durationMaxMs, execution.durationMs);
    }
  }
  // In id order, for the same reason as the test cases.
  return Array.from(byTestCase.values()).sort((a, b) =>
    compareIds(a.testCaseId, b.testCaseId),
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

/**
 * Complete the run when this was its last shard. The row lock orders the
 * shards of a run: the count of ingested shards, a statement later, sees every
 * shard that took the lock before.
 */
async function completeRunIfLastShard(
  trx: TransactionOrKnex,
  testRun: { id: string; shardTotal: number },
): Promise<void> {
  await trx("test_runs").where("id", testRun.id).forUpdate().select("id");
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
 * stats, and the counts of the shard.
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
  const date = getStatsDay(createdAt);
  const counts = Object.fromEntries(
    OUTCOMES.map((outcome) => [
      `${outcome}Count`,
      executions.filter(
        (execution) =>
          execution.kind === "test" && execution.outcome === outcome,
      ).length,
    ]),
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
        ...shardValues,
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
    await completeRunIfLastShard(trx, testRun);
  });
}
