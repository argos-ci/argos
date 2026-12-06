/**
 * The audit log reads an account's rows newest first, and the purge deletes
 * them with the account, which checks the foreign key on every account deleted.
 * `action` and `userId` are included for the page count and the user filter,
 * which then read the index alone.
 */
const name = "audit_trails_accountid_date_index";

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
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ON audit_trails ("accountId", date DESC, id DESC) INCLUDE (action, "userId")`,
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

export const config = { transaction: false };
