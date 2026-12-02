/**
 * Billing counts a bucket in the period it was completed rather than created:
 * a build opened before a period ends and finished after it would otherwise
 * land in a period already billed.
 *
 * No backfill. Billing reads `coalesce("completedAt", "createdAt")`, so buckets
 * completed before this column existed keep the period they were billed in,
 * and so do the ones the previous release completes while this one rolls out.
 *
 * The index mirrors `screenshot_buckets_projectid_createdat_index` on that
 * expression: billing reads a project's buckets over a window, and the counts
 * in the index keep the scan index-only. Postgres only answers an expression
 * from an index that also holds its columns, so both dates are included too:
 * without them every bucket in the window is a heap fetch. Activity reports
 * still read the creation date through the old index.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    ALTER TABLE screenshot_buckets
    ADD COLUMN IF NOT EXISTS "completedAt" timestamp with time zone
  `);

  // A failed concurrent build leaves an invalid index that `IF NOT EXISTS`
  // would accept on the next deploy. See
  // 20260817142631_screenshot-buckets-project-created-index.js.
  const invalid = await knex.raw(`
    SELECT 1
    FROM pg_class c
    JOIN pg_index i ON i.indexrelid = c.oid
    WHERE c.relname = 'screenshot_buckets_projectid_billedat_index'
      AND NOT i.indisvalid
  `);

  if (invalid.rows.length > 0) {
    await knex.raw(`
      DROP INDEX CONCURRENTLY screenshot_buckets_projectid_billedat_index
    `);
  }

  await knex.raw(`
    CREATE INDEX CONCURRENTLY IF NOT EXISTS screenshot_buckets_projectid_billedat_index
    ON screenshot_buckets ("projectId", (coalesce("completedAt", "createdAt")))
    INCLUDE ("screenshotCount", "storybookScreenshotCount", "completedAt", "createdAt")
  `);
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`
    DROP INDEX CONCURRENTLY IF EXISTS screenshot_buckets_projectid_billedat_index
  `);
  await knex.raw(`
    ALTER TABLE screenshot_buckets DROP COLUMN IF EXISTS "completedAt"
  `);
};

// `CREATE INDEX CONCURRENTLY` cannot run inside a transaction.
export const config = { transaction: false };
