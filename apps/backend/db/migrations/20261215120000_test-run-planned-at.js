/**
 * When the first shard of a run asked for durations to plan it. Every shard
 * reads the full days before that day (UTC), which no longer change, so they
 * all compute the same split. Null for a run planned without them.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.dateTime("plannedAt");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.dropColumn("plannedAt");
  });
};
