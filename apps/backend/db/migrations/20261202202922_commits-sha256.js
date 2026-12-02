/**
 * Room for the 64-character SHAs of SHA-256 repositories. Widening a varchar
 * only changes the catalog: no rewrite of the table or of its unique index.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`ALTER TABLE commits ALTER COLUMN sha TYPE varchar(64)`);
};

/**
 * Fails while a SHA-256 commit is stored.
 *
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`ALTER TABLE commits ALTER COLUMN sha TYPE varchar(40)`);
};
