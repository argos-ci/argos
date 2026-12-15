/**
 * Test reports uploaded from CI, the history test balancing and flakiness
 * read. A run groups the reports of its shards; each report lists the tests it
 * ran, stored as one execution per test.
 *
 * `test_case_executions` grows with every test of every run, and
 * `test_case_daily_stats` with every test of every day, so both are
 * partitioned by month: retention drops a whole partition instead of deleting
 * rows, and reads go through the test case, never a date index spanning every
 * project. Partitions are created as reports arrive
 * (`src/test-report/partition.ts`).
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("test_runs", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("projectId").unsigned().notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    table.string("name", 255).notNullable();
    table.string("framework", 255).notNullable();
    // The parallel nonce shared by the shards of a run. Null for a run of one.
    table.string("externalId", 255);
    table.integer("shardTotal").notNullable();
    table.string("commit", 64).notNullable();
    table.text("branch").notNullable();
    table.integer("prNumber");
    table.string("prHeadCommit", 64);
    table.string("ciProvider", 255);
    table.string("runId", 255);
    table.integer("runAttempt");
    table.text("authSource").notNullable();
    table.enum("status", ["pending", "complete"]).notNullable();
    table.unique(["projectId", "name", "externalId"]);
  });
  // Retention deletes runs by age across every project.
  await knex.raw(
    `CREATE INDEX test_runs_createdat_index ON test_runs ("createdAt")`,
  );

  await knex.schema.createTable("test_run_shards", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("testRunId").unsigned().notNullable();
    table.foreign("testRunId").references("test_runs.id").onDelete("cascade");
    table.integer("index").notNullable();
    // Of the gzipped report, part of its key in the bucket, so a shard never
    // reads a file another database's shard of the same id uploaded.
    table.string("sha256", 64).notNullable();
    table.specificType("jobStatus", "job_status").notNullable();
    table.dateTime("finalizedAt");
    table.dateTime("ingestedAt");
    table.dateTime("startedAt");
    table.integer("durationMs");
    table.string("frameworkVersion", 255);
    // Of the shard's tests, not its files. A run's are the sum of its shards'.
    table.integer("passedCount").notNullable().defaultTo(0);
    table.integer("failedCount").notNullable().defaultTo(0);
    table.integer("flakyCount").notNullable().defaultTo(0);
    table.integer("skippedCount").notNullable().defaultTo(0);
    table.unique(["testRunId", "index"]);
  });
  // What `requeueStalled` scans every ten minutes, among shards kept for months.
  await knex.raw(
    `CREATE INDEX test_run_shards_pending_finalizedat_index ON test_run_shards ("finalizedAt") WHERE "jobStatus" = 'pending'`,
  );

  await knex.schema.createTable("test_cases", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("projectId").unsigned().notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    // SHA-256 of the variant, file and title path: see `getTestCaseKey`.
    table.string("key", 64).notNullable();
    table.enum("kind", ["test", "file"]).notNullable();
    table.string("file", 1024).notNullable();
    table.jsonb("titlePath").notNullable();
    table.string("variant", 255);
    table.unique(["projectId", "key"]);
  });
  // Balancing asks for the files a shard can run.
  await knex.raw(
    `CREATE INDEX test_cases_projectid_file_index ON test_cases ("projectId", file)`,
  );

  await knex.raw(
    `CREATE TYPE test_case_outcome AS ENUM ('passed', 'failed', 'flaky', 'skipped')`,
  );

  // No foreign key to the shard: every row of an ingest would check the one
  // shard the ingest just claimed, a third of the insert's time. Deleting a
  // shard deletes its executions first (`src/test-report/purge.ts`).
  await knex.raw(`
    CREATE TABLE test_case_executions (
      "createdAt" timestamp with time zone NOT NULL,
      "testRunShardId" bigint NOT NULL,
      "testCaseId" bigint NOT NULL REFERENCES test_cases (id) ON DELETE CASCADE,
      "repeatIndex" smallint NOT NULL,
      outcome test_case_outcome NOT NULL,
      attempts smallint NOT NULL,
      "durationMs" integer NOT NULL,
      PRIMARY KEY ("testRunShardId", "testCaseId", "repeatIndex", "createdAt")
    ) PARTITION BY RANGE ("createdAt")
  `);
  // A test's history, and the lookups a deleted test case cascades through.
  await knex.raw(`
    CREATE INDEX test_case_executions_testcaseid_createdat_index
    ON test_case_executions ("testCaseId", "createdAt")
  `);

  // Over the executions that passed on their first attempt, the duration
  // columns are the time a test takes when nothing goes wrong, which is what
  // balancing plans for.
  await knex.raw(`
    CREATE TABLE test_case_daily_stats (
      "testCaseId" bigint NOT NULL REFERENCES test_cases (id) ON DELETE CASCADE,
      date date NOT NULL,
      passed integer NOT NULL,
      failed integer NOT NULL,
      flaky integer NOT NULL,
      skipped integer NOT NULL,
      "durationSumMs" bigint NOT NULL,
      "durationCount" integer NOT NULL,
      "durationMaxMs" integer NOT NULL,
      PRIMARY KEY ("testCaseId", date)
    ) PARTITION BY RANGE (date)
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`DROP TABLE test_case_daily_stats`);
  await knex.raw(`DROP TABLE test_case_executions`);
  await knex.raw(`DROP TYPE test_case_outcome`);
  await knex.schema.dropTable("test_cases");
  await knex.schema.dropTable("test_run_shards");
  await knex.schema.dropTable("test_runs");
};
