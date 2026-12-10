export const config = { transaction: false };

/**
 * The sweep running scheduled rules reads them by when they next run.
 * Partial: only rules with a Schedule trigger have a time.
 */
const name = "automation_rules_nextscheduledat_index";

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  // A concurrent build that fails leaves an invalid index, which `IF NOT
  // EXISTS` would then report as built.
  const invalid = await knex.raw(
    `SELECT 1
     FROM pg_class c
     JOIN pg_index i ON i.indexrelid = c.oid
     WHERE c.relname = ?
       AND NOT i.indisvalid`,
    [name],
  );
  if (invalid.rows.length > 0) {
    await knex.raw(`DROP INDEX CONCURRENTLY ??`, [name]);
  }
  await knex.raw(
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ON automation_rules ("nextScheduledAt") WHERE "nextScheduledAt" IS NOT NULL`,
    [name],
  );
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
};
