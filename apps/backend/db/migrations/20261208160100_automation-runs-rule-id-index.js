export const config = { transaction: false };

/**
 * A rule's latest runs, read by the rules list and the editor, come from one
 * range of this index rather than every run of the rule, sorted. It covers
 * what the index on `automationRuleId` alone did.
 */
const name = "automation_runs_automationruleid_id_index";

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
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ON automation_runs ("automationRuleId", id)`,
    [name],
  );
  await knex.raw(
    `DROP INDEX CONCURRENTLY IF EXISTS automation_runs_automationruleid_index`,
  );
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.raw(
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS automation_runs_automationruleid_index ON automation_runs ("automationRuleId")`,
  );
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
};
