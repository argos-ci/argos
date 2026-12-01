/**
 * The commit author's email, matched against the verified emails of a
 * project's members to show their avatar. Never shown itself.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("commits", (table) => {
    table.string("authorEmail", 255);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("commits", (table) => {
    table.dropColumn("authorEmail");
  });
};
