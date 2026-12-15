const TABLES = ["project_tokens", "user_access_tokens"];

/**
 * An API key found in a public location (reported through TruffleHog's
 * Secrets Revocation Program): `exposedAt` is when Argos learned it,
 * `exposureUrl` where it was found. Argos revokes it a week later.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  for (const table of TABLES) {
    await knex.schema.alterTable(table, (t) => {
      t.dateTime("exposedAt");
      t.text("exposureUrl");
    });
    await knex.raw(
      `ALTER TABLE ${table} ADD CONSTRAINT ${table}_exposure_check CHECK (("exposedAt" IS NULL) = ("exposureUrl" IS NULL))`,
    );
    await knex.raw(
      `CREATE INDEX ${table}_exposed_at_index ON ${table} ("exposedAt") WHERE "exposedAt" IS NOT NULL`,
    );
  }
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  for (const table of TABLES) {
    await knex.raw(`DROP INDEX ${table}_exposed_at_index`);
    await knex.raw(
      `ALTER TABLE ${table} DROP CONSTRAINT ${table}_exposure_check`,
    );
    await knex.schema.alterTable(table, (t) => {
      t.dropColumn("exposureUrl");
      t.dropColumn("exposedAt");
    });
  }
};
