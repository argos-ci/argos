/**
 * A resolved test also regresses when it keeps changing as often as before its
 * fix, with a different diff each time. The change rate since the fix counts
 * from the day the fix reached the reference branch. The trail of such a
 * regression keeps the rates that triggered it in `data`.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_resolutions", (table) => {
    // `resolvedAt` for a test resolved from now on. For one resolved in a
    // commit, the first reference build containing it, null until then.
    table.dateTime("landedAt");
  });
  await knex.raw(`
    UPDATE test_resolutions SET "landedAt" = "resolvedAt" WHERE commit IS NULL
  `);
  await knex.raw(`
    ALTER TABLE test_resolutions
    ADD CONSTRAINT test_resolutions_landed_at
    CHECK (commit IS NOT NULL OR "landedAt" IS NOT NULL)
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("test_resolutions", (table) => {
    table.dropColumn("landedAt");
  });
};
