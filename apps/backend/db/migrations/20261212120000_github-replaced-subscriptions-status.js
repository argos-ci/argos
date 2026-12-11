/**
 * A GitHub Marketplace plan change ended the replaced subscription but left
 * its status "active". Give those the status of an ended subscription.
 * `canceledAt` stays empty: nobody asked to cancel them.
 *
 * Stripe subscriptions are left out: their status is Stripe's to state.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    UPDATE subscriptions
    SET status = 'canceled', "updatedAt" = now()
    WHERE provider = 'github'
      AND status = 'active'
      AND "endDate" < now()
  `);
};

/**
 * The rows updated here cannot be told apart from the ones a cancellation
 * closed, so there is nothing safe to undo.
 */
export const down = async () => {};
