/**
 * What a bucket holds before its build is finalized, so the plan and spend
 * limits can count it: billing counts a bucket once it is complete, and a
 * build that never finishes would otherwise store screenshots no limit sees.
 *
 * The counters default to 0, which Postgres records without rewriting the
 * table. The index only covers open buckets that received screenshots, the
 * few rows the limits read.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    ALTER TABLE screenshot_buckets
    ADD COLUMN IF NOT EXISTS "uploadedScreenshotCount" integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "uploadedStorybookScreenshotCount" integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "lastUploadAt" timestamp with time zone
  `);

  // A failed concurrent build leaves an invalid index that `IF NOT EXISTS`
  // would accept on the next deploy. See
  // 20260817142631_screenshot-buckets-project-created-index.js.
  const invalid = await knex.raw(`
    SELECT 1
    FROM pg_class c
    JOIN pg_index i ON i.indexrelid = c.oid
    WHERE c.relname = 'screenshot_buckets_projectid_open_uploads_index'
      AND NOT i.indisvalid
  `);

  if (invalid.rows.length > 0) {
    await knex.raw(`
      DROP INDEX CONCURRENTLY screenshot_buckets_projectid_open_uploads_index
    `);
  }

  await knex.raw(`
    CREATE INDEX CONCURRENTLY IF NOT EXISTS screenshot_buckets_projectid_open_uploads_index
    ON screenshot_buckets ("projectId", "lastUploadAt")
    INCLUDE ("uploadedScreenshotCount", "uploadedStorybookScreenshotCount")
    WHERE complete = false AND "lastUploadAt" IS NOT NULL
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`
    DROP INDEX CONCURRENTLY IF EXISTS screenshot_buckets_projectid_open_uploads_index
  `);
  await knex.raw(`
    ALTER TABLE screenshot_buckets
    DROP COLUMN IF EXISTS "uploadedScreenshotCount",
    DROP COLUMN IF EXISTS "uploadedStorybookScreenshotCount",
    DROP COLUMN IF EXISTS "lastUploadAt"
  `);
};

// `CREATE INDEX CONCURRENTLY` cannot run inside a transaction.
export const config = { transaction: false };
