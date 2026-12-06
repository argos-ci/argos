/**
 * `audit_trails` becomes the audit log of an account. `accountId` is the
 * account the action happened in, so an action on the team itself needs no
 * project. A project's rows move with it to another account: a purge deleting
 * an account's rows then never takes the usage another account was billed for.
 *
 * `accountId` stays nullable until every process writes it: the version being
 * replaced keeps inserting rows without one while this one rolls out. The next
 * migration fills the rows written before.
 *
 * `authType` is how the user who acted signed in, or `scim` for the team's
 * Identity Provider, and `source` the client the request came through (`cli`,
 * `mcp`). `agent` is the coding agent that acted for the user, as on comments.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  // Each change is instant once it holds the lock. Fail the deploy rather than
  // queue every ignored change behind a long query.
  await knex.raw(`SET LOCAL lock_timeout = '5s'`);
  await knex.schema.alterTable("audit_trails", (table) => {
    table.bigInteger("accountId");
    table.string("authType", 32);
    table.string("source", 32);
    table.string("agent", 255);
    table.setNullable("projectId");
  });
  // Checked by the next migration, which does not block writes while it reads
  // the table.
  await knex.raw(`
    ALTER TABLE audit_trails
    ADD CONSTRAINT audit_trails_accountid_foreign
    FOREIGN KEY ("accountId") REFERENCES accounts(id) NOT VALID
  `);
  await knex.raw(`
    COMMENT ON COLUMN audit_trails."accountId" IS 'Account the action happened in';
    COMMENT ON COLUMN audit_trails."projectId" IS 'Project related to the action, for an action on a project';
    COMMENT ON COLUMN audit_trails."authType" IS 'How the user signed in (session, pat, oauth), or scim for the Identity Provider. Null when Argos acted';
    COMMENT ON COLUMN audit_trails.source IS 'Client the request came through (cli, mcp), null for the web app or a direct API call';
    COMMENT ON COLUMN audit_trails.agent IS 'Coding agent that acted on the user''s behalf, an id from src/agent/registry.ts';
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex("audit_trails").whereNull("projectId").delete();
  await knex.schema.alterTable("audit_trails", (table) => {
    table.dropForeign("accountId");
    table.dropColumn("accountId");
    table.dropColumn("authType");
    table.dropColumn("source");
    table.dropColumn("agent");
    table.dropNullable("projectId");
  });
  await knex.raw(`
    COMMENT ON COLUMN audit_trails."projectId" IS 'Project related to the action';
  `);
};
