/**
 * A rule becomes a graph: a trigger, then steps that can branch. Each rule
 * turns into its events and conditions followed by its actions, with the ids
 * `createLinearAutomationGraph` gives them.
 *
 * `on`, `if` and `then` are left in place: tasks still running the previous
 * release read and write them until the deploy finishes. The model writes them
 * from the graph, and a trigger rebuilds the graph from them when they are all
 * a write changes, which is how that release creates and edits rules. They are
 * dropped, with the trigger, in a later migration.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.jsonb("graph");
  });
  await knex.raw(`
    CREATE FUNCTION automation_rule_legacy_graph(
      events jsonb,
      condition jsonb,
      actions jsonb
    ) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
      SELECT jsonb_build_object(
        'version', 1,
        'trigger', jsonb_build_object(
          'events', events,
          'when', jsonb_build_object(
            'match', 'all',
            'conditions', COALESCE(condition->'all', '[]'::jsonb)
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
            FROM jsonb_array_elements(actions) WITH ORDINALITY AS t(action, position)
          ),
          '[]'::jsonb
        )
      )
    $$
  `);
  await knex.raw(`
    UPDATE automation_rules
    SET graph = automation_rule_legacy_graph("on", "if", "then")
  `);
  await knex.raw(
    `ALTER TABLE automation_rules ALTER COLUMN graph SET NOT NULL`,
  );
  await knex.raw(`
    CREATE FUNCTION automation_rules_sync_legacy_graph() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.graph IS NULL THEN
          NEW.graph := automation_rule_legacy_graph(NEW."on", NEW."if", NEW."then");
        END IF;
      ELSIF NEW.graph IS NOT DISTINCT FROM OLD.graph
        AND (NEW."on", NEW."if", NEW."then")
          IS DISTINCT FROM (OLD."on", OLD."if", OLD."then") THEN
        NEW.graph := automation_rule_legacy_graph(NEW."on", NEW."if", NEW."then");
      END IF;
      RETURN NEW;
    END
    $$
  `);
  await knex.raw(`
    CREATE TRIGGER automation_rules_sync_legacy_graph
    BEFORE INSERT OR UPDATE ON automation_rules
    FOR EACH ROW EXECUTE FUNCTION automation_rules_sync_legacy_graph()
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(
    `DROP TRIGGER automation_rules_sync_legacy_graph ON automation_rules`,
  );
  await knex.raw(`DROP FUNCTION automation_rules_sync_legacy_graph()`);
  await knex.raw(
    `DROP FUNCTION automation_rule_legacy_graph(jsonb, jsonb, jsonb)`,
  );
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dropColumn("graph");
  });
};
