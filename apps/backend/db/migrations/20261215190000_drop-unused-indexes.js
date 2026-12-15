export const config = { transaction: false };

/**
 * Indexes no query used in production between August and December 2026, 7 GB
 * written on every upload.
 *
 * @type {Record<string, string>}
 */
const indexes = {
  screenshots_createdat: `screenshots ("createdAt" DESC)`,
  builds_number_index: `builds (number)`,
  builds_jobstatus_index: `builds ("jobStatus")`,
  screenshot_buckets_complete_index: `screenshot_buckets (complete)`,
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  for (const name of Object.keys(indexes)) {
    await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  for (const [name, definition] of Object.entries(indexes)) {
    // A concurrent build that failed leaves an invalid index behind.
    await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
    await knex.raw(`CREATE INDEX CONCURRENTLY ?? ON ${definition}`, [name]);
  }
};
