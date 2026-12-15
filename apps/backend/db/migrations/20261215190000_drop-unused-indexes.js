export const config = { transaction: false };

/**
 * Indexes nothing needs, about 50 GB in production and written on every
 * upload. The planner never picked the first four between August and December
 * 2026.
 *
 * - `screenshots_name_index`: names are looked up within a bucket, which
 *   `screenshots_screenshotbucketid_index` finds.
 * - `screenshot_diffs_buildid_active_idx`: it spared the Tests lists a read of
 *   the table, but the latest builds they ask for are too fresh for an
 *   index-only scan. `screenshot_diffs_buildid_index` serves them as well.
 *
 * @type {Record<string, string>}
 */
const indexes = {
  screenshots_createdat: `screenshots ("createdAt" DESC)`,
  builds_number_index: `builds (number)`,
  builds_jobstatus_index: `builds ("jobStatus")`,
  screenshot_buckets_complete_index: `screenshot_buckets (complete)`,
  screenshots_name_index: `screenshots (name)`,
  screenshot_diffs_buildid_active_idx: `screenshot_diffs ("buildId") INCLUDE ("testId", "compareScreenshotId") WHERE "testId" IS NOT NULL`,
};

/** `screenshots_name_index` as production names it: its table was rebuilt. */
const productionNameIndex = "screenshots_copy_name_idx";

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  for (const name of [...Object.keys(indexes), productionNameIndex]) {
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
