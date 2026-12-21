/**
 * The test results each project ran, by UTC day and framework, to price Test
 * insights on. Kept by project, like screenshot buckets, so usage follows a
 * transferred project to its new account and stays while the account lives.
 *
 * `test_run_shards."testDurationMs"` stays null on the shards ingested before
 * the ingest counted them: `test-report/bin/count-test-results` counts those.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_run_shards", (table) => {
    table.integer("testDurationMs");
  });
  await knex.schema.createTable("test_result_daily_usage", (table) => {
    table.bigInteger("projectId").notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    table.date("date").notNullable().index();
    table.string("framework", 255).notNullable();
    table.integer("testResultCount").notNullable();
    table.bigInteger("testDurationMs").notNullable();
    table.primary(["projectId", "date", "framework"]);
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.dropTable("test_result_daily_usage");
  await knex.schema.alterTable("test_run_shards", (table) => {
    table.dropColumn("testDurationMs");
  });
};
