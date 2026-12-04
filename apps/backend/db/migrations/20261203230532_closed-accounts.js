/**
 * What a hosting provider must keep after an account closes (Décret n°
 * 2021-1362): names and emails for 5 years, logins for 1 year. No foreign
 * keys, since a team's account and team rows are deleted.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("closed_accounts", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable().index();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("accountId").notNullable();
    table.bigInteger("userId");
    table.jsonb("ownerIds");
    table.enum("reason", ["requested", "inactive"]).notNullable();
    table.string("name");
    table.jsonb("emails").notNullable();
    table.jsonb("logins");
  });

  await knex.raw(`
    ALTER TABLE closed_accounts
    ADD CONSTRAINT closed_accounts_user_or_team
    CHECK (num_nonnulls("userId", "ownerIds") = 1)
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("closed_accounts");
};
