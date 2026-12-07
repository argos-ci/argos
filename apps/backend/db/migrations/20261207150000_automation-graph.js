/**
 * A rule becomes a graph: a trigger, then steps that can branch. Each rule
 * turns into its events and conditions followed by its actions, with the ids
 * `createLinearAutomationGraph` gives them.
 *
 * `on`, `if` and `then` are left in place and still written: tasks still
 * running the previous release read them until the deploy finishes. They are
 * dropped in a later migration.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.jsonb("graph");
  });
  await knex.raw(`
    UPDATE automation_rules SET graph = jsonb_build_object(
      'version', 1,
      'trigger', jsonb_build_object(
        'events', "on",
        'when', jsonb_build_object(
          'match', 'all',
          'conditions', COALESCE("if"->'all', '[]'::jsonb)
        )
      ),
      'steps', COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', 'action-' || position,
              'type', 'action',
              'action', action
            )
            ORDER BY position
          )
          FROM jsonb_array_elements("then") WITH ORDINALITY AS actions(action, position)
        ),
        '[]'::jsonb
      )
    )
  `);
  await knex.raw(
    `ALTER TABLE automation_rules ALTER COLUMN graph SET NOT NULL`,
  );
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dropColumn("graph");
  });
};
