/**
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("user_signup_attributions", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("userId").notNullable().unique();
    table.foreign("userId").references("users.id").onDelete("cascade");
    table.jsonb("firstTouch");
    table.jsonb("lastTouch");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("user_signup_attributions");
};
