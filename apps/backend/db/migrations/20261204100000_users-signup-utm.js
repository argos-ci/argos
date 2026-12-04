/**
 * The campaign a user signed up from: the `utm_source` and `utm_campaign` of
 * the link that brought them, when there was one.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("users", (table) => {
    table.string("signupUtmSource");
    table.string("signupUtmCampaign");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("users", (table) => {
    table.dropColumn("signupUtmSource");
    table.dropColumn("signupUtmCampaign");
  });
};
