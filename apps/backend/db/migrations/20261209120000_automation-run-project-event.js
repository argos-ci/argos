/**
 * A run records the project event it was triggered with, so a rule calling a
 * webhook sends that event. The retention purge deletes events after a week,
 * which leaves the run without one.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table
      .bigInteger("projectEventId")
      .references("project_events.id")
      .onDelete("SET NULL");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table.dropColumn("projectEventId");
  });
};
