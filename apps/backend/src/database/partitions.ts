import { startOfUTCMonth } from "@/util/utc-month";

import { knex } from "./knex";

/**
 * A table partitioned by month, so retention drops whole months instead of
 * deleting rows one by one. Partitions are named `<table>_y<year>m<month>`.
 */
export type MonthlyPartitionedTable = {
  name: string;
  /**
   * Write a bound as the partition column reads it: a date as a day, a
   * timestamp as an instant, never in the session's zone.
   */
  formatBound: (date: Date) => string;
  /**
   * Room left in each page, in percent, for a table whose rows are updated:
   * an update that fits in its page skips the index (a HOT update).
   */
  fillfactor?: number;
};

function getPartitionName(table: string, date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${table}_y${date.getUTCFullYear()}m${month}`;
}

async function checkTableExists(name: string): Promise<boolean> {
  const result = await knex.raw<{ rows: { name: string | null }[] }>(
    `SELECT to_regclass(?) AS name`,
    [name],
  );
  return result.rows[0]?.name != null;
}

/**
 * Create the partition holding `date`, unless it exists. The check is a
 * catalog lookup: creating takes a lock on the whole table, so it only happens
 * once a month.
 */
export async function ensureMonthlyPartition(
  table: MonthlyPartitionedTable,
  date: Date,
): Promise<void> {
  const name = getPartitionName(table.name, date);
  if (await checkTableExists(name)) {
    return;
  }
  const from = table.formatBound(startOfUTCMonth(date, 0));
  const to = table.formatBound(startOfUTCMonth(date, 1));
  // A partitioned table holds no storage parameter: each partition takes its
  // own.
  const storage = table.fillfactor
    ? ` WITH (fillfactor = ${Number(table.fillfactor)})`
    : "";
  try {
    // Partition bounds can't be bound parameters; both are dates we built.
    await knex.raw(
      `CREATE TABLE IF NOT EXISTS ?? PARTITION OF ?? FOR VALUES FROM ('${from}') TO ('${to}')${storage}`,
      [name, table.name],
    );
  } catch (error) {
    // Two jobs creating the same partition: `IF NOT EXISTS` doesn't cover the
    // one that loses the race on the catalog.
    if (await checkTableExists(name)) {
      return;
    }
    throw error;
  }
}

/**
 * Drop the partitions of `table` holding only rows from before `before`, and
 * return how many. Detached concurrently first: dropping an attached partition
 * locks the whole table, and with it every write, until the drop gets its
 * turn.
 */
export async function dropMonthlyPartitions(
  table: string,
  before: Date,
): Promise<number> {
  // Detached ones too: a run stopped between the detach and the drop leaves
  // the table behind, outside the partitioned one. A table allows one pending
  // detach, so one left by a stopped run is finalized before any other
  // starts.
  const result = await knex.raw<{
    rows: { name: string; attached: boolean; detachPending: boolean }[];
  }>(
    `SELECT
      child.relname AS name,
      inherits.inhrelid IS NOT NULL AS attached,
      coalesce(inherits.inhdetachpending, false) AS "detachPending"
    FROM pg_class child
    LEFT JOIN pg_inherits inherits ON inherits.inhrelid = child.oid
    WHERE child.relkind = 'r' AND child.relname LIKE ?
    ORDER BY "detachPending" DESC, name`,
    [`${table}_y%`],
  );
  const pattern = new RegExp(`^${table}_y(\\d{4})m(\\d{2})$`);
  let dropped = 0;
  for (const { name, attached, detachPending } of result.rows) {
    const match = pattern.exec(name);
    if (!match) {
      continue;
    }
    // The month is 1-based: as a 0-based index, it is the month after, where
    // the partition ends.
    const to = new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
    if (to > before) {
      continue;
    }
    if (attached) {
      // A detach interrupted halfway leaves the partition pending: only
      // `FINALIZE` completes it.
      await knex.raw(
        detachPending
          ? `ALTER TABLE ?? DETACH PARTITION ?? FINALIZE`
          : `ALTER TABLE ?? DETACH PARTITION ?? CONCURRENTLY`,
        [table, name],
      );
    }
    await knex.raw(`DROP TABLE ??`, [name]);
    dropped++;
  }
  return dropped;
}
