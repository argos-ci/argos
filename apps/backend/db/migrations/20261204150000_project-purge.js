/**
 * `accounts.deletedAt`: the account was deleted and its row waits for the
 * purge to remove its projects. `projects.purgedAt`: the purge removed a
 * deleted project's content and kept its usage.
 *
 * `screenshot_buckets`: the purge keeps a purged project's buckets, which hold
 * the usage the account was billed for, and clears their branch, commit and
 * build name.
 *
 * `audit_trails` records project actions too, a project deletion or the media
 * it billed, so the test and the user become optional and `data` holds what
 * the action needs.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  // Each change is instant once it holds its table's lock, but waiting for the
  // lock behind a long query would queue every upload behind it. Fail the
  // deploy instead, and run it again.
  await knex.raw(`SET LOCAL lock_timeout = '5s'`);
  await knex.schema.alterTable("accounts", (table) => {
    table.dateTime("deletedAt");
  });
  await knex.schema.alterTable("projects", (table) => {
    table.dateTime("purgedAt");
  });
  await knex.schema.alterTable("screenshot_buckets", (table) => {
    table.setNullable("name");
    table.setNullable("commit");
    table.setNullable("branch");
  });
  await knex.schema.alterTable("audit_trails", (table) => {
    table.setNullable("testId");
    table.setNullable("userId");
    table.jsonb("data");
  });
  await knex.raw(`
    COMMENT ON COLUMN audit_trails."testId" IS 'Test related to the action, for an action on a test';
    COMMENT ON COLUMN audit_trails."userId" IS 'User who performed the action, unless Argos did';
    COMMENT ON COLUMN audit_trails.action IS 'Action performed, e.g., ''files.ignored'', ''project.deleted''';
    COMMENT ON COLUMN audit_trails.data IS 'What the action needs to be read back';
    COMMENT ON COLUMN screenshot_buckets.name IS 'Name of the build, null once its project is purged';
    COMMENT ON COLUMN screenshot_buckets.commit IS 'Commit of the build, null once its project is purged';
    COMMENT ON COLUMN screenshot_buckets.branch IS 'Branch of the build, null once its project is purged';
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex("audit_trails").whereNull("testId").orWhereNull("userId").delete();
  await knex.schema.alterTable("audit_trails", (table) => {
    table.dropColumn("data");
    table.dropNullable("userId");
    table.dropNullable("testId");
  });
  await knex.raw(`
    COMMENT ON COLUMN audit_trails."testId" IS 'Test related to the action';
    COMMENT ON COLUMN audit_trails."userId" IS 'User who performed the action';
    COMMENT ON COLUMN audit_trails.action IS 'Action performed, e.g., ''file.ignored'', ''file.unignored''';
    COMMENT ON COLUMN screenshot_buckets.name IS NULL;
    COMMENT ON COLUMN screenshot_buckets.commit IS NULL;
    COMMENT ON COLUMN screenshot_buckets.branch IS NULL;
  `);
  await knex("screenshot_buckets")
    .whereNull("commit")
    .update({ name: "", commit: "", branch: "" });
  await knex.schema.alterTable("screenshot_buckets", (table) => {
    table.dropNullable("branch");
    table.dropNullable("commit");
    table.dropNullable("name");
  });
  await knex.schema.alterTable("projects", (table) => {
    table.dropColumn("purgedAt");
  });
  await knex.schema.alterTable("accounts", (table) => {
    table.dropColumn("deletedAt");
  });
};
