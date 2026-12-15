export const config = { transaction: false };

/**
 * It served one query, the latest screenshot of a test, which now reads
 * `screenshot_diffs_test_id_id_desc_idx`. 62 GB in production.
 */
const name = "screenshot_diffs_testid_createdat_desc_cmp_notnull_idx";

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  // A concurrent build that failed leaves an invalid index behind.
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
  await knex.raw(
    `CREATE INDEX CONCURRENTLY ?? ON screenshot_diffs ("testId", "createdAt" DESC) INCLUDE ("compareScreenshotId") WHERE "compareScreenshotId" IS NOT NULL`,
    [name],
  );
};
