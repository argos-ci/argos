import {
  ensureMonthlyPartition,
  type MonthlyPartitionedTable,
} from "@/database/partitions";

export const EXECUTIONS_TABLE = {
  name: "test_case_executions",
  formatBound: (date) => date.toISOString(),
} satisfies MonthlyPartitionedTable;

export const DAILY_STATS_TABLE = {
  name: "test_case_daily_stats",
  formatBound: (date) => date.toISOString().slice(0, 10),
  // Every run of the day updates the day's row of each of its tests.
  fillfactor: 70,
} satisfies MonthlyPartitionedTable;

/** Create the partitions an ingest at `date` writes to. */
export async function ensureTestReportPartitions(date: Date): Promise<void> {
  await ensureMonthlyPartition(EXECUTIONS_TABLE, date);
  await ensureMonthlyPartition(DAILY_STATS_TABLE, date);
}
