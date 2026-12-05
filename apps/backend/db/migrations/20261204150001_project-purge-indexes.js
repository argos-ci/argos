/**
 * Postgres checks a foreign key on every row deleted from the table it points
 * to, and without an index on the referencing column each check scans the
 * whole table. These are the columns that reference what the project purge
 * deletes: builds, screenshot diffs, build reviews, tests, comments and media
 * versions. Then what the purge looks up: media objects by key, and deleted
 * projects and accounts, every 10 minutes. Partial when most rows leave the
 * column empty.
 *
 * And the deleted media versions every media usage figure reads by project,
 * a few rows among the audit trail's test actions.
 */
const indexes = [
  { table: "screenshot_diff_reviews", column: "screenshotDiffId" },
  { table: "automation_runs", column: "buildId" },
  { table: "automation_runs", column: "buildReviewId", partial: true },
  { table: "comments", column: "buildReviewId", partial: true },
  { table: "comments", column: "threadId", partial: true },
  { table: "comments", column: "mediaVersionId", partial: true },
  { table: "comment_mentions", column: "mentionedBuildId", partial: true },
  {
    table: "comment_mentions",
    column: "mentionedScreenshotDiffId",
    partial: true,
  },
  { table: "comment_mentions", column: "mentionedTestId", partial: true },
  { table: "media", column: "buildId", partial: true },
  { table: "media", column: "screenshotDiffId", partial: true },
  { table: "ignored_changes", column: "testId" },
  { table: "audit_trails", column: "testId" },
  { table: "media_versions", column: "key" },
  { table: "projects", column: "deletedAt", partial: true },
  { table: "accounts", column: "deletedAt", partial: true },
].map((index) => ({
  ...index,
  name: `${index.table}_${index.column.toLowerCase()}_index`,
}));

const deletedMediaIndex = "audit_trails_deleted_media_projectid_index";

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  for (const { table, column, partial, name } of indexes) {
    await createIndex(
      knex,
      name,
      partial
        ? knex.raw(`ON ?? (??) WHERE ?? IS NOT NULL`, [table, column, column])
        : knex.raw(`ON ?? (??)`, [table, column]),
    );
  }
  // A literal: DDL takes no bound parameters.
  await createIndex(
    knex,
    deletedMediaIndex,
    knex.raw(
      `ON audit_trails ("projectId") WHERE action = 'media_version.deleted'`,
    ),
  );
};

/**
 * A concurrent build that fails leaves the index in place, marked invalid,
 * and `IF NOT EXISTS` alone would then report success on an index no query
 * can use. Only an invalid one is dropped, never a working one built ahead of
 * the deploy.
 *
 * @param { import("knex").Knex } knex
 * @param {string} name
 * @param { import("knex").Knex.Raw } definition
 */
async function createIndex(knex, name, definition) {
  const invalid = await knex.raw(
    `SELECT 1
     FROM pg_class c
     JOIN pg_index i ON i.indexrelid = c.oid
     WHERE c.relname = ?
       AND NOT i.indisvalid`,
    [name],
  );
  if (invalid.rows.length > 0) {
    await knex.raw(`DROP INDEX CONCURRENTLY ??`, [name]);
  }
  await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ?`, [
    name,
    definition,
  ]);
}

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [deletedMediaIndex]);
  for (const { name } of indexes) {
    await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [name]);
  }
};

export const config = { transaction: false };
