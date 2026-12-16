/**
 * The durations the shards of a suite plan from on a commit, saved by the
 * first request for them. Shards ask at different times while reports keep
 * landing, and two that read different durations run some tests twice and skip
 * others.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.createTable("test_duration_pins", (table) => {
    table.bigInteger("projectId").notNullable();
    table.string("name", 255).notNullable();
    table.string("commit", 64).notNullable();
    table.enum("kind", ["test", "file"]).notNullable();
    table.bigInteger("testRunId").notNullable().index();
    table.foreign("testRunId").references("test_runs.id").onDelete("cascade");
    table.specificType("testCaseIds", "bigint[]").notNullable();
    // Of the test case at the same position.
    table.specificType("durationsMs", "integer[]").notNullable();
    table.primary(["projectId", "name", "commit", "kind"]);
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.dropTable("test_duration_pins");
};
