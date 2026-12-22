/**
 * Record when the running billing period of a subscription closes.
 *
 * It cannot be worked out from `startDate`: a subscription billed on the 31st
 * renews on February 28th, and its period then runs until March 31st, not
 * March 28th. `NULL` means the subscription was not synced with Stripe since
 * the column existed, or that GitHub bills it.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("subscriptions", (table) => {
    table.dateTime("periodEndDate");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("subscriptions", (table) => {
    table.dropColumn("periodEndDate");
  });
};
