/**
 * Enterprise plans include the same test minutes as Pro: 10,000 a month, over
 * the whole year on the yearly plan. A contract that includes more says so in
 * the metadata of its Stripe price.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.raw(`
    UPDATE plans
    SET "includedTestMinutes" =
      10000 * CASE "interval" WHEN 'year' THEN 12 ELSE 1 END
    WHERE name IN ('enterprise', 'Entreprise Annual')
  `);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.raw(`
    UPDATE plans
    SET "includedTestMinutes" = NULL
    WHERE name IN ('enterprise', 'Entreprise Annual')
  `);
};
