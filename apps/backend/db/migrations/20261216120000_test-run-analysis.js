/**
 * What each shard of a test run reports about balancing, and what Argos works
 * out once the last one is in (`src/test-report/analysis.ts`). The run's
 * columns are null until then.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_run_shards", (table) => {
    table.boolean("balanced").notNullable().defaultTo(false);
    // Null when the report doesn't say, as from reporters older than balancing.
    table.integer("plannedTestCount");
  });
  await knex.schema.alterTable("test_runs", (table) => {
    table.enum("balancing", ["on", "off", "mixed"]);
    table.integer("durationMs");
    table.integer("unbalancedEstimateMs");
    table.integer("balancedEstimateMs");
    table.integer("duplicateTestCount");
    table.integer("unrunTestCount");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.dropColumn("unrunTestCount");
    table.dropColumn("duplicateTestCount");
    table.dropColumn("balancedEstimateMs");
    table.dropColumn("unbalancedEstimateMs");
    table.dropColumn("durationMs");
    table.dropColumn("balancing");
  });
  await knex.schema.alterTable("test_run_shards", (table) => {
    table.dropColumn("plannedTestCount");
    table.dropColumn("balanced");
  });
};
