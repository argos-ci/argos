/**
 * The suites that ran each test. Test cases belong to the project, since two
 * suites can run the same one, and their daily stats don't say which did.
 * `projectId` repeats that of the test: projects share suite names, and without
 * it Postgres reads the tests of every project with a suite of that name.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.createTable("test_case_suites", (table) => {
    table.bigInteger("projectId").notNullable();
    table.string("suite", 255).notNullable();
    table.bigInteger("testCaseId").notNullable().index();
    table.foreign("testCaseId").references("test_cases.id").onDelete("cascade");
    table.primary(["projectId", "suite", "testCaseId"]);
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.dropTable("test_case_suites");
};
