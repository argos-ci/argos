import { addDays } from "@argos/util/date";

import { knex } from "@/database";
import { dropMonthlyPartitions } from "@/database/partitions";
import { startOfUTCMonth } from "@/util/utc-month";

import { DAILY_STATS_TABLE, EXECUTIONS_TABLE } from "./partition";
import { deleteTestCases, deleteTestRunRows } from "./purge";

/** Runs and their executions are kept at least this long. */
export const RUN_RETENTION_DAYS = 90;

/** Daily stats keep a year of trends, and the month before to compare it. */
const DAILY_STATS_RETENTION_DAYS = 395;

/** Each run takes its shards and their executions. */
const RUN_BATCH_SIZE = 100;

const TEST_CASE_BATCH_SIZE = 1000;

/**
 * Delete the test cases no daily stats refer to any more: tests renamed or
 * deleted over a year ago. Stats outlive executions, so these have none
 * either. An ingest about to add the first rows of one fails on its foreign
 * key and is retried, creating it again.
 */
async function deleteUnusedTestCases(): Promise<void> {
  let lastId = "0";
  for (;;) {
    const ids: string[] = await knex("test_cases")
      .where("id", ">", lastId)
      .orderBy("id")
      .limit(TEST_CASE_BATCH_SIZE)
      .pluck("id");
    const last = ids.at(-1);
    if (!last) {
      return;
    }
    lastId = last;
    const unused: string[] = await knex("test_cases")
      .whereIn("id", ids)
      .whereNotExists(
        knex("test_case_daily_stats")
          .select(knex.raw("1"))
          .whereRaw(`"testCaseId" = test_cases.id`),
      )
      .pluck("id");
    if (unused.length > 0) {
      await deleteTestCases(unused);
    }
  }
}

/**
 * Delete expired test runs and stats. Partitions are dropped a month at a
 * time, so what is kept starts with the month holding the oldest day kept: a
 * retention of 90 days keeps up to four months. The reports themselves expire
 * in the bucket (`infra/lib/test-reports-stack.ts`), after the runs.
 */
export async function purgeExpiredTestReports(now: Date): Promise<void> {
  const droppedStats = await dropMonthlyPartitions(
    DAILY_STATS_TABLE.name,
    startOfUTCMonth(addDays(now, -DAILY_STATS_RETENTION_DAYS), 0),
  );
  // Stats only go a month at a time, so test cases only lose their last ones
  // then.
  if (droppedStats > 0) {
    await deleteUnusedTestCases();
  }

  const runCutoff = startOfUTCMonth(addDays(now, -RUN_RETENTION_DAYS), 0);
  // Partitions first: the executions of the runs are then mostly gone.
  await dropMonthlyPartitions(EXECUTIONS_TABLE.name, runCutoff);
  for (;;) {
    const ids: string[] = await knex("test_runs")
      .where("createdAt", "<", runCutoff.toISOString())
      .limit(RUN_BATCH_SIZE)
      .pluck("id");
    if (ids.length > 0) {
      await deleteTestRunRows(ids);
    }
    if (ids.length < RUN_BATCH_SIZE) {
      return;
    }
  }
}
