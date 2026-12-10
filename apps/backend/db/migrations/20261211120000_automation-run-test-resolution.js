/**
 * A run triggered by a test regressing records the resolution that regressed,
 * which its actions read the test and the fix from. Set to null when the test
 * is deleted or unresolved: the run stays in the rule's history.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table
      .bigInteger("testResolutionId")
      .references("test_resolutions.id")
      .onDelete("SET NULL");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table.dropColumn("testResolutionId");
  });
};
