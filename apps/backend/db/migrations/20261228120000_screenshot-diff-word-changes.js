/**
 * `screenshot_diffs` is written to all day: give up after 5s rather than hold
 * every write to it behind this one while it waits for the table's lock.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`SET LOCAL lock_timeout = '5s'`);
  await knex.schema.alterTable("screenshot_diffs", (table) => {
    table.jsonb("wordChanges");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`SET LOCAL lock_timeout = '5s'`);
  await knex.schema.alterTable("screenshot_diffs", (table) => {
    table.dropColumn("wordChanges");
  });
};
