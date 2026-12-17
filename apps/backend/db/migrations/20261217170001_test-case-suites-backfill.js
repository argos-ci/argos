// Knex runs the pending migrations in one transaction unless one opts out, and
// the foreign key the previous one adds would block new test cases until this
// one ends.
export const config = { transaction: false };

/**
 * The suites of the tests reported so far.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.raw(`
    INSERT INTO test_case_suites ("projectId", suite, "testCaseId")
    SELECT DISTINCT
      test_runs."projectId",
      test_runs.name,
      test_case_executions."testCaseId"
    FROM test_case_executions
    JOIN test_run_shards
      ON test_run_shards.id = test_case_executions."testRunShardId"
    JOIN test_runs ON test_runs.id = test_run_shards."testRunId"
    ON CONFLICT DO NOTHING
  `);
};

/**
 * @returns { Promise<void> }
 */
export const down = async () => {};
