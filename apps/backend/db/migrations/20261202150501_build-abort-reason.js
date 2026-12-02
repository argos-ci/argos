/**
 * Why a build was aborted, and the notification that tells the pull request.
 * A build is aborted when its account runs out of capacity while it is still
 * receiving screenshots.
 *
 * The check is added `NOT VALID` and validated on its own: validating it in
 * the same statement scans `builds` under the lock that blocks every write.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.raw(`
    ALTER TABLE builds ADD COLUMN IF NOT EXISTS "abortReason" text
  `);
  await knex.raw(`
    ALTER TABLE builds DROP CONSTRAINT IF EXISTS "builds_abortReason_check"
  `);
  await knex.raw(`
    ALTER TABLE builds ADD CONSTRAINT "builds_abortReason_check"
    CHECK ("abortReason" = ANY (ARRAY['no-plan'::text, 'out-of-capacity'::text, 'spend-limit'::text]))
    NOT VALID
  `);
  await knex.raw(`
    ALTER TABLE builds VALIDATE CONSTRAINT "builds_abortReason_check"
  `);
  await knex.raw(`
    ALTER TYPE build_notifications_type ADD VALUE IF NOT EXISTS 'aborted'
  `);
};

/**
 * Postgres cannot drop a value from an enum, so `aborted` stays in
 * `build_notifications_type`.
 *
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.raw(`
    ALTER TABLE builds DROP COLUMN IF EXISTS "abortReason"
  `);
};

// Each statement commits on its own: `VALIDATE CONSTRAINT` must not run under
// the lock `ADD CONSTRAINT` takes.
export const config = { transaction: false };
