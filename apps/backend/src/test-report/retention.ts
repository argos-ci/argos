import { addDays } from "@argos/util/date";

import { TestRun } from "@/database/models";

import { dropPartitions, ensurePartitions } from "./partition";

/** Runs and their executions are kept at least this long. */
const RUN_RETENTION_DAYS = 90;

/** Daily stats keep a year of trends, and the month before to compare it. */
const DAILY_STATS_RETENTION_DAYS = 395;

/** Each run cascades to its shards and their executions. */
const RUN_BATCH_SIZE = 100;

/**
 * Partitions are dropped a month at a time, so what is kept starts with the
 * month holding the oldest day kept: a retention of 90 days keeps up to four
 * months.
 */
function getRetentionStart(now: Date, days: number): Date {
  const oldest = addDays(now, -days);
  return new Date(Date.UTC(oldest.getUTCFullYear(), oldest.getUTCMonth(), 1));
}

/**
 * Delete expired test runs and stats, and create next month's partitions
 * before the first report needs them. The reports themselves expire in the
 * bucket (`infra/lib/test-reports-stack.ts`), after the runs.
 */
export async function purgeExpiredTestReports(now: Date): Promise<void> {
  await ensurePartitions(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  );

  await dropPartitions(
    "test_case_daily_stats",
    getRetentionStart(now, DAILY_STATS_RETENTION_DAYS),
  );

  const runCutoff = getRetentionStart(now, RUN_RETENTION_DAYS);
  // Partitions first: what the runs cascade to is then already gone.
  await dropPartitions("test_case_executions", runCutoff);
  for (;;) {
    const deleted = await TestRun.query()
      .whereIn(
        "id",
        TestRun.query()
          .select("id")
          .where("createdAt", "<", runCutoff.toISOString())
          .limit(RUN_BATCH_SIZE),
      )
      .delete();
    if (deleted < RUN_BATCH_SIZE) {
      return;
    }
  }
}
