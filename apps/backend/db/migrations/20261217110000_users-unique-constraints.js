const CONSTRAINTS = [
  { name: "users_email_unique", column: "email" },
  { name: "users_gitlabuserid_unique", column: "gitlabUserId" },
];

/**
 * Production has both since `20240329130227_googleUserId`, but `structure.sql`
 * never did, so the databases loaded from it accepted duplicates that
 * production rejects.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  for (const { name, column } of CONSTRAINTS) {
    const { rows } = await knex.raw(
      `SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = ?`,
      [name],
    );
    if (rows.length === 0) {
      await knex.raw(`ALTER TABLE users ADD CONSTRAINT ?? UNIQUE (??)`, [
        name,
        column,
      ]);
    }
  }
};

/**
 * Production's constraints predate this migration: rolling it back must not
 * drop them.
 */
export const down = async () => {};
