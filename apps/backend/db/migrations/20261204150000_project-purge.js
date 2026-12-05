/**
 * `accounts.deletedAt`: the account was deleted and its row waits for the
 * purge to remove its projects. `projects.purgedAt`: the purge removed a
 * deleted project's content and kept its usage.
 *
 * `audit_trails` records project actions too, a project deletion or the media
 * it billed, so the test and the user become optional and `data` holds what
 * the action needs.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("accounts", (table) => {
    table.dateTime("deletedAt");
  });
  await knex.schema.alterTable("projects", (table) => {
    table.dateTime("purgedAt");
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
  `);
  await knex.schema.alterTable("projects", (table) => {
    table.dropColumn("purgedAt");
  });
  await knex.schema.alterTable("accounts", (table) => {
    table.dropColumn("deletedAt");
  });
};
