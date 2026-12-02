/**
 * What the revenue page needs to read an invoice line by line.
 *
 * - `lines`: each line's ex-tax amount after discounts, the stretch it covers,
 *   and how its price bills (interval, licensed or metered). One invoice can
 *   mix a year's plan, the overage of the year before and a one-off, and
 *   only the lines tell them apart.
 * - `finalizedAt`: when the invoice took effect, which files it into a month.
 * - `eurRate`: the euros per unit of its currency Stripe settled its payments
 *   at, for an invoice raised in another currency and paid through Stripe.
 *
 * Existing rows read null until the next deep sweep re-reads them, and the
 * page refuses to report from a row missing its lines.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("stripe_invoices", (table) => {
    table.jsonb("lines");
    table.dateTime("finalizedAt");
    table.double("eurRate");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("stripe_invoices", (table) => {
    table.dropColumn("lines");
    table.dropColumn("finalizedAt");
    table.dropColumn("eurRate");
  });
};
