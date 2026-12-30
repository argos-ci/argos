/**
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("oauth_clients", (table) => {
    table.dateTime("metadataExpiresAt");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("oauth_clients", (table) => {
    table.dropColumn("metadataExpiresAt");
  });
};
