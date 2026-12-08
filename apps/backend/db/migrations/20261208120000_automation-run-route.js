/**
 * A run records the route it took through its rule's graph, and each action
 * run the step it ran, so the editor can show a run on the canvas. Runs from
 * before keep both null.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table.jsonb("visitedNodeIds");
  });
  await knex.schema.alterTable("automation_action_runs", (table) => {
    table.text("stepId");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_action_runs", (table) => {
    table.dropColumn("stepId");
  });
  await knex.schema.alterTable("automation_runs", (table) => {
    table.dropColumn("visitedNodeIds");
  });
};
