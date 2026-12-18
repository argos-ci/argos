const TYPES = [
  "trial",
  "cancellation",
  "enterprise_offer",
  "enterprise_renewal",
];

/**
 * @param {string[]} types
 */
function typeCheck(types) {
  return `CHECK (type = ANY (ARRAY[${types.map((type) => `'${type}'::text`).join(", ")}]))`;
}

/**
 * The email announcing the December 2026 price cut (ARG-593), sent once per
 * team.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    ALTER TABLE team_outreach DROP CONSTRAINT team_outreach_type_check
  `);
  await knex.raw(`
    ALTER TABLE team_outreach ADD CONSTRAINT team_outreach_type_check
    ${typeCheck([...TYPES, "pricing_change"])}
  `);
  await knex.raw(`
    CREATE UNIQUE INDEX team_outreach_pricing_change_unique
    ON team_outreach ("teamId") WHERE type = 'pricing_change'
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`DROP INDEX team_outreach_pricing_change_unique`);
  await knex("team_outreach").where("type", "pricing_change").delete();
  await knex.raw(`
    ALTER TABLE team_outreach DROP CONSTRAINT team_outreach_type_check
  `);
  await knex.raw(`
    ALTER TABLE team_outreach ADD CONSTRAINT team_outreach_type_check
    ${typeCheck(TYPES)}
  `);
};
