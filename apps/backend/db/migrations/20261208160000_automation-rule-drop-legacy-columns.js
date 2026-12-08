/**
 * Drop `on`, `if` and `then`, with the trigger that rebuilt a graph from
 * them: every running task reads and writes the graph now.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(
    `DROP TRIGGER automation_rules_sync_legacy_graph ON automation_rules`,
  );
  await knex.raw(`DROP FUNCTION automation_rules_sync_legacy_graph()`);
  await knex.raw(
    `DROP FUNCTION automation_rule_legacy_graph(jsonb, jsonb, jsonb)`,
  );
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dropColumn("on");
    table.dropColumn("if");
    table.dropColumn("then");
  });
};

/**
 * Bring the columns back from the graphs, empty for a graph they cannot
 * describe, then the trigger. In that order: filled with the trigger in
 * place, the columns would rewrite the graphs they come from.
 *
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.jsonb("on").notNullable().defaultTo("[]");
    table.jsonb("if");
    table.jsonb("then").notNullable().defaultTo("[]");
  });
  await knex.raw(`
    WITH legacy AS (
      SELECT
        id,
        (
          graph->'trigger'->'when'->>'match' = 'all'
          OR jsonb_array_length(graph->'trigger'->'when'->'conditions') <= 1
        )
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(graph->'steps') AS step
          WHERE step->>'type' <> 'action'
        ) AS linear
      FROM automation_rules
    )
    UPDATE automation_rules AS rule SET
      "on" = CASE WHEN legacy.linear
        THEN rule.graph->'trigger'->'events' ELSE '[]'::jsonb END,
      "if" = jsonb_build_object('all', CASE WHEN legacy.linear
        THEN rule.graph->'trigger'->'when'->'conditions' ELSE '[]'::jsonb END),
      "then" = CASE WHEN legacy.linear THEN COALESCE(
        (
          SELECT jsonb_agg(step->'action' ORDER BY position)
          FROM jsonb_array_elements(rule.graph->'steps')
            WITH ORDINALITY AS t(step, position)
        ),
        '[]'::jsonb
      ) ELSE '[]'::jsonb END
    FROM legacy
    WHERE legacy.id = rule.id
  `);
  await knex.raw(`ALTER TABLE automation_rules ALTER COLUMN "if" SET NOT NULL`);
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
