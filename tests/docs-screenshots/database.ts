import { knex } from "../../apps/backend/src/database";
import { truncateAll } from "../../apps/backend/src/database/testing";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

/**
 * Empties the database. Ids start over too: the color of an avatar comes from
 * its account's, so two images of one person would not match otherwise.
 */
export async function resetDatabase(): Promise<void> {
  await truncateAll(knex);
  const { rows } = await knex.raw<{ rows: { sequencename: string }[] }>(
    "SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND sequencename NOT LIKE 'knex_%'",
  );
  await knex.raw(
    rows
      .map(({ sequencename }) => `ALTER SEQUENCE "${sequencename}" RESTART`)
      .join(";"),
  );
}
