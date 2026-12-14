import { addDays } from "@argos/util/date";

import { knex } from "@/database";
import { dropMonthlyPartitions } from "@/database/partitions";
import { startOfUTCMonth } from "@/util/utc-month";

import { DAILY_STATS_TABLE, EXECUTIONS_TABLE } from "./partition";
import { deleteTestRunRows } from "./purge";

/** Runs and their executions are kept at least this long. */
const RUN_RETENTION_DAYS = 90;

/** Daily stats keep a year of trends, and the month before to compare it. */
const DAILY_STATS_RETENTION_DAYS = 395;

/** Each run takes its shards and their executions. */
const RUN_BATCH_SIZE = 100;

/**
 * Delete expired test runs and stats. Partitions are dropped a month at a
 * time, so what is kept starts with the month holding the oldest day kept: a
 * retention of 90 days keeps up to four months. The reports themselves expire
 * in the bucket (`infra/lib/test-reports-stack.ts`), after the runs.
 */
export async function purgeExpiredTestReports(now: Date): Promise<void> {
  await dropMonthlyPartitions(
    DAILY_STATS_TABLE.name,
    startOfUTCMonth(addDays(now, -DAILY_STATS_RETENTION_DAYS), 0),
  );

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
