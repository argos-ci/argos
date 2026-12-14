import { addDays } from "@argos/util/date";

import { knex } from "@/database";
import { TestRun } from "@/database/models";

import { dropExecutionPartitions, ensureExecutionPartition } from "./partition";

/** Runs and their executions are kept at least this long. */
const RUN_RETENTION_DAYS = 90;

/** Daily stats keep a year of trends, and the month before to compare it. */
const DAILY_STATS_RETENTION_DAYS = 395;

/** Each run cascades to its shards and their executions. */
const RUN_BATCH_SIZE = 100;

const DAILY_STATS_BATCH_SIZE = 5000;

/**
 * Executions are dropped a month at a time, so runs go with the month that
 * holds the oldest day still kept: kept between 90 days and four months.
 */
function getRunRetentionStart(now: Date): Date {
  const oldest = addDays(now, -RUN_RETENTION_DAYS);
  return new Date(Date.UTC(oldest.getUTCFullYear(), oldest.getUTCMonth(), 1));
}

/**
 * Delete expired test runs and stats, and create next month's partition before
 * the first report needs it. The reports themselves expire in the bucket
 * (`infra/lib/test-reports-stack.ts`), after the runs.
 */
export async function purgeExpiredTestReports(now: Date): Promise<void> {
  await ensureExecutionPartition(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  );

  const runCutoff = getRunRetentionStart(now);
  // Partitions first: what the runs cascade to is then already gone.
  await dropExecutionPartitions(runCutoff);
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
      break;
    }
  }

  const statsCutoff = addDays(now, -DAILY_STATS_RETENTION_DAYS)
    .toISOString()
    .slice(0, 10);
  for (;;) {
    const deleted = await knex("test_case_daily_stats")
      .whereIn(
        ["testCaseId", "date"],
        knex("test_case_daily_stats")
          .select("testCaseId", "date")
          .where("date", "<", statsCutoff)
          .limit(DAILY_STATS_BATCH_SIZE),
      )
      .delete();
    if (deleted < DAILY_STATS_BATCH_SIZE) {
      break;
    }
  }
}
