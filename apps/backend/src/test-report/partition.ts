import { knex } from "@/database";

/**
 * `test_case_executions` is partitioned by month of `createdAt`, so retention
 * drops whole months instead of deleting rows one by one.
 */

const PARENT_TABLE = "test_case_executions";

const PARTITION_NAME = /^test_case_executions_y(\d{4})m(\d{2})$/;

function getMonthStart(year: number, monthIndex: number): Date {
  return new Date(Date.UTC(year, monthIndex, 1));
}

function getPartition(date: Date) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return {
    name: `${PARENT_TABLE}_y${year}m${String(month + 1).padStart(2, "0")}`,
    from: getMonthStart(year, month),
    to: getMonthStart(year, month + 1),
  };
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
export async function ensureExecutionPartition(date: Date): Promise<void> {
  const { name, from, to } = getPartition(date);
  if (await checkTableExists(name)) {
    return;
  }
  try {
    // Partition bounds can't be bound parameters; both are dates we built.
    await knex.raw(
      `CREATE TABLE IF NOT EXISTS ?? PARTITION OF ?? FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
      [name, PARENT_TABLE],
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
 * Drop the partitions holding only executions created before `before`.
 * Detached concurrently first: dropping an attached partition locks the whole
 * table, and with it every ingest, until the drop gets its turn.
 */
export async function dropExecutionPartitions(before: Date): Promise<void> {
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
    [`${PARENT_TABLE}_y%`],
  );
  for (const { name, attached, detachPending } of result.rows) {
    const match = PARTITION_NAME.exec(name);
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
        [PARENT_TABLE, name],
      );
    }
    await knex.raw(`DROP TABLE ??`, [name]);
  }
}
