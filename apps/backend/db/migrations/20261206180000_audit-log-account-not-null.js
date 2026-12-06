/**
 * Every process now writes `audit_trails."accountId"`, so the column becomes
 * NOT NULL. The rows the version before the audit log wrote while it rolled
 * out get their account first, the one of their project.
 *
 * Each step runs on its own: a validated check lets `SET NOT NULL` skip its
 * scan of the table, and only the steps that need it lock the table, briefly.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    UPDATE audit_trails
    SET "accountId" = projects."accountId"
    FROM projects
    WHERE projects.id = audit_trails."projectId"
      AND audit_trails."accountId" IS NULL
  `);
  // Dropped first so a run that timed out on its last step can run again.
  await withLockTimeout(knex, async (trx) => {
    await trx.raw(
      `ALTER TABLE audit_trails DROP CONSTRAINT IF EXISTS audit_trails_accountid_not_null`,
    );
    await trx.raw(`
      ALTER TABLE audit_trails
      ADD CONSTRAINT audit_trails_accountid_not_null
      CHECK ("accountId" IS NOT NULL) NOT VALID
    `);
  });
  await knex.raw(
    `ALTER TABLE audit_trails VALIDATE CONSTRAINT audit_trails_accountid_not_null`,
  );
  await withLockTimeout(knex, async (trx) => {
    await trx.raw(
      `ALTER TABLE audit_trails ALTER COLUMN "accountId" SET NOT NULL`,
    );
    await trx.raw(
      `ALTER TABLE audit_trails DROP CONSTRAINT audit_trails_accountid_not_null`,
    );
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(
    `ALTER TABLE audit_trails ALTER COLUMN "accountId" DROP NOT NULL`,
  );
};

/**
 * Run `fn` in a transaction that gives up after 5s rather than hold every
 * audit log write behind it while it waits for the table's lock.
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
