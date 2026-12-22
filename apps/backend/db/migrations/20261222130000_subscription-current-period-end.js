/**
 * When the billing period of a subscription ends, as Stripe states it. Null
 * until the subscription is synced again, at its next build or renewal.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.alterTable("subscriptions", (table) => {
    table.dateTime("currentPeriodEndDate");
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.alterTable("subscriptions", (table) => {
    table.dropColumn("currentPeriodEndDate");
  });
};
