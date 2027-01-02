/**
 * Whether each test run is billable, and the test time of the billable ones
 * (`src/test-report/billing.ts`).
 *
 * Usage is kept by project, like screenshot buckets, so it follows a transferred
 * project to its new account and stays while the account lives. `testRunId` is
 * not a foreign key: retention deletes runs within a yearly billing period.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.enum("billingVerdict", [
      "billable",
      "not_balanced",
      "first_runs",
      "low_gain",
    ]);
  });
  await knex.schema.createTable("billable_test_run_usage", (table) => {
    table.bigInteger("testRunId").primary();
    table.bigInteger("projectId").notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    // Null once the project is purged, as the names of its builds.
    table.string("suite", 255);
    table.dateTime("ranAt").notNullable();
    // The shards of a run each store theirs as an integer: together, they can
    // exceed one.
    table.bigInteger("testDurationMs").notNullable();
    table.index(["projectId", "ranAt"]);
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.dropTable("billable_test_run_usage");
  await knex.schema.alterTable("test_runs", (table) => {
    table.dropColumn("billingVerdict");
  });
};
