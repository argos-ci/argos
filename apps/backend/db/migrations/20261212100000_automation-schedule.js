/**
 * A rule with a Schedule trigger records when it next runs, which a sweep
 * reads. A run it starts has no build: it records the activity summary it
 * sends instead.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dateTime("nextScheduledAt");
  });
  await knex.schema.alterTable("automation_runs", (table) => {
    table.jsonb("summary");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dropColumn("nextScheduledAt");
  });
  await knex.schema.alterTable("automation_runs", (table) => {
    table.dropColumn("summary");
  });
};
