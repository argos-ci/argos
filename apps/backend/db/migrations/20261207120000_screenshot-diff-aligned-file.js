/**
 * The mask of a layout shift's aligned view is a file of its own, next to the
 * diff's mask in `fileId`.
 *
 * `screenshot_diffs` is large and written to all day, so each step runs on its
 * own: the column and the constraint only need the table's lock briefly, the
 * constraint is validated without holding writes back, and the index is built
 * concurrently. It only holds the diffs that have an aligned mask, for the
 * foreign key check a deleted file runs.
 */
const constraint = "screenshot_diffs_alignedfileid_foreign";
const index = "screenshot_diffs_alignedfileid_index";

/**
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  // Dropped first so a run that stopped after this step can run again.
  await withLockTimeout(knex, async (trx) => {
    await trx.raw(
      `ALTER TABLE screenshot_diffs ADD COLUMN IF NOT EXISTS "alignedFileId" bigint`,
    );
    await trx.raw(`ALTER TABLE screenshot_diffs DROP CONSTRAINT IF EXISTS ??`, [
      constraint,
    ]);
    await trx.raw(
      `ALTER TABLE screenshot_diffs
       ADD CONSTRAINT ?? FOREIGN KEY ("alignedFileId") REFERENCES files (id) NOT VALID`,
      [constraint],
    );
  });
  await knex.raw(`ALTER TABLE screenshot_diffs VALIDATE CONSTRAINT ??`, [
    constraint,
  ]);

  // A concurrent build that fails leaves an invalid index, which `IF NOT
  // EXISTS` would then report as built.
  const invalid = await knex.raw(
    `SELECT 1
     FROM pg_class c
     JOIN pg_index i ON i.indexrelid = c.oid
     WHERE c.relname = ?
       AND NOT i.indisvalid`,
    [index],
  );
  if (invalid.rows.length > 0) {
    await knex.raw(`DROP INDEX CONCURRENTLY ??`, [index]);
  }
  await knex.raw(
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ON screenshot_diffs ("alignedFileId") WHERE "alignedFileId" IS NOT NULL`,
    [index],
  );
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ??`, [index]);
  await withLockTimeout(knex, async (trx) => {
    await trx.raw(
      `ALTER TABLE screenshot_diffs DROP COLUMN IF EXISTS "alignedFileId"`,
    );
  });
};

/**
 * Run `fn` in a transaction that gives up after 5s rather than hold every
 * write to the table behind it while it waits for the table's lock.
 *
 * @param {import('knex').Knex} knex
 * @param {(trx: import('knex').Knex.Transaction) => Promise<unknown>} fn
 */
async function withLockTimeout(knex, fn) {
  await knex.transaction(async (trx) => {
    await trx.raw(`SET LOCAL lock_timeout = '5s'`);
    await fn(trx);
  });
}

export const config = { transaction: false };
