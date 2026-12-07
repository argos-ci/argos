/**
 * Give the rows written before their account, the one of their project, then
 * check the foreign key the previous migration added without reading the
 * table. Neither blocks the writes the deploy keeps serving.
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
  await knex.raw(
    `ALTER TABLE audit_trails VALIDATE CONSTRAINT audit_trails_accountid_foreign`,
  );
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async () => {};
