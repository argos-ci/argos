import { knex } from "@/database";

/**
 * The tables partitioned by month, so retention drops whole months instead of
 * deleting rows one by one. A bound is written as the column's type reads it:
 * a date as a day, a timestamp as an instant, never in the session's zone.
 */
const PARTITIONED_TABLES = [
  {
    name: "test_case_executions",
    formatBound: (date: Date) => date.toISOString(),
  },
  {
    name: "test_case_daily_stats",
    formatBound: (date: Date) => date.toISOString().slice(0, 10),
  },
] as const;

type PartitionedTable = (typeof PARTITIONED_TABLES)[number];

function getMonthStart(year: number, monthIndex: number): Date {
  return new Date(Date.UTC(year, monthIndex, 1));
}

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

async function ensurePartition(
  table: PartitionedTable,
  date: Date,
): Promise<void> {
  const name = getPartitionName(table.name, date);
  if (await checkTableExists(name)) {
    return;
  }
  const { formatBound } = table;
  const from = formatBound(
    getMonthStart(date.getUTCFullYear(), date.getUTCMonth()),
  );
  const to = formatBound(
    getMonthStart(date.getUTCFullYear(), date.getUTCMonth() + 1),
  );
  try {
    // Partition bounds can't be bound parameters; both are dates we built.
    await knex.raw(
      `CREATE TABLE IF NOT EXISTS ?? PARTITION OF ?? FOR VALUES FROM ('${from}') TO ('${to}')`,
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
 * Create the partitions holding `date`, unless they exist. The check is a
 * catalog lookup: creating takes a lock on the whole table, so it only happens
 * once a month.
 */
export async function ensurePartitions(date: Date): Promise<void> {
  for (const table of PARTITIONED_TABLES) {
    await ensurePartition(table, date);
  }
}

/**
 * Drop the partitions of `table` holding only rows from before `before`.
 * Detached concurrently first: dropping an attached partition locks the whole
 * table, and with it every ingest, until the drop gets its turn.
 */
export async function dropPartitions(
  table: PartitionedTable["name"],
  before: Date,
): Promise<void> {
  // Detached ones too: a run stopped between the detach and the drop leaves
  // the table behind, outside the partitioned one.
  const result = await knex.raw<{
    rows: { name: string; attached: boolean; detachPending: boolean }[];
  }>(
    `SELECT
      child.relname AS name,
      inherits.inhrelid IS NOT NULL AS attached,
      coalesce(inherits.inhdetachpending, false) AS "detachPending"
    FROM pg_class child
    LEFT JOIN pg_inherits inherits ON inherits.inhrelid = child.oid
    WHERE child.relkind = 'r' AND child.relname LIKE ?`,
    [`${table}_y%`],
  );
  const pattern = new RegExp(`^${table}_y(\\d{4})m(\\d{2})$`);
  for (const { name, attached, detachPending } of result.rows) {
    const match = pattern.exec(name);
    if (!match) {
      continue;
    }
    // The month is 1-based: as a 0-based index, it is the month after, where
    // the partition ends.
    const to = getMonthStart(Number(match[1]), Number(match[2]));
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
  }
}
