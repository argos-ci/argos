/**
 * A test marked as fixed, and whether it flaked again since. One row per test
 * that has a resolution: unresolving deletes it, and the history lives in
 * `audit_trails`, each entry with the commit, pull request or build it is
 * about.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("audit_trails", (table) => {
    // The commit and pull request a test was resolved in.
    table.string("commit", 64);
    table.integer("pullRequestNumber");
    table.text("pullRequestUrl");
    // The build that saw a resolved test flake again.
    table.bigInteger("buildId").unsigned();
    table.foreign("buildId").references("builds.id").onDelete("set null");
  });

  await knex.schema.createTable("test_resolutions", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("testId").unsigned().notNullable().unique();
    table.foreign("testId").references("tests.id").onDelete("cascade");
    table.bigInteger("projectId").unsigned().notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    table.enum("status", ["resolved", "regressed"]).notNullable();
    table.dateTime("resolvedAt").notNullable();
    // Null when a pull request resolved it and its author has no Argos account.
    table.bigInteger("resolvedById").unsigned();
    table.foreign("resolvedById").references("users.id").onDelete("set null");
    table.string("commit", 64);
    table.integer("pullRequestNumber");
    table.text("pullRequestUrl");
    table.dateTime("regressedAt");
    table.bigInteger("regressedBuildId").unsigned();
    table
      .foreign("regressedBuildId")
      .references("builds.id")
      .onDelete("set null");
  });

  // Every reference build asks whether its project has a resolved test before
  // looking at its diffs, so most builds stop at this index.
  await knex.raw(`
    CREATE INDEX test_resolutions_projectid_status_idx
    ON test_resolutions ("projectId", status)
  `);
  // Deleting a project deletes its builds one by one, and each nulls the rows
  // pointing at it: without these, a scan of the whole table per build.
  await knex.raw(`
    CREATE INDEX audit_trails_buildid_index
    ON audit_trails ("buildId") WHERE "buildId" IS NOT NULL
  `);
  await knex.raw(`
    CREATE INDEX test_resolutions_regressedbuildid_index
    ON test_resolutions ("regressedBuildId") WHERE "regressedBuildId" IS NOT NULL
  `);
  await knex.raw(`
    ALTER TABLE test_resolutions
    ADD CONSTRAINT test_resolutions_pull_request
    CHECK (("pullRequestNumber" IS NULL) = ("pullRequestUrl" IS NULL))
  `);
  await knex.raw(`
    ALTER TABLE test_resolutions
    ADD CONSTRAINT test_resolutions_regressed_at
    CHECK ((status = 'regressed') = ("regressedAt" IS NOT NULL))
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("test_resolutions");
  await knex.schema.alterTable("audit_trails", (table) => {
    table.dropColumn("commit");
    table.dropColumn("pullRequestNumber");
    table.dropColumn("pullRequestUrl");
    table.dropColumn("buildId");
  });
};
