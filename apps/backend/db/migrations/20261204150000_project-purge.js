/**
 * `accounts.deletedAt`: the account was deleted and its row waits for the
 * purge to remove its projects. `projects.purgedAt`: the purge removed a
 * deleted project's content and kept its usage.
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
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("projects", (table) => {
    table.dropColumn("purgedAt");
  });
  await knex.schema.alterTable("accounts", (table) => {
    table.dropColumn("deletedAt");
  });
};
