import { invariant } from "@argos/util/invariant";

import { knex } from "@/database/knex";

/**
 * The billable test minutes of a group of `billable_test_run_usage as usage`
 * rows. Everything that shows, limits or bills them reads this total, so they
 * agree: whole minutes, a started one left out.
 */
export const BILLABLE_TEST_MINUTES_SQL = `floor(coalesce(sum(usage."testDurationMs"), 0) / 60000)::float8`;

/**
 * The billable test minutes of an account, over the runs that started from
 * `from` to `to` (excluded).
 *
 * An account gets those of the projects it has now, deleted ones included, as
 * its screenshots are billed.
 */
export async function getBillableTestMinutes(input: {
  accountId: string;
  from: Date;
  to: Date;
  /**
   * Leaves out the runs counted since, to compare the usage with what it was: a
   * run is counted once analyzed, minutes after it started.
   */
  countedBefore?: Date | null;
}): Promise<number> {
  const query = knex("billable_test_run_usage as usage")
    .join("projects", "projects.id", "usage.projectId")
    .where("projects.accountId", input.accountId)
    .where("usage.ranAt", ">=", input.from.toISOString())
    .where("usage.ranAt", "<", input.to.toISOString())
    .select<{ minutes: number }[]>(
      knex.raw(`${BILLABLE_TEST_MINUTES_SQL} as minutes`),
    );
  if (input.countedBefore) {
    query.where("usage.countedAt", "<", input.countedBefore.toISOString());
  }
  const [usage] = await query;
  invariant(usage, "An aggregate query returned no row");
  return usage.minutes;
}

/** The same for several accounts, those without any left out. */
export async function getBillableTestMinutesByAccountId(input: {
  accountIds: string[];
  from: Date;
  to: Date;
}): Promise<Map<string, number>> {
  const rows = await knex("billable_test_run_usage as usage")
    .join("projects", "projects.id", "usage.projectId")
    .whereIn("projects.accountId", input.accountIds)
    .where("usage.ranAt", ">=", input.from.toISOString())
    .where("usage.ranAt", "<", input.to.toISOString())
    .groupBy("projects.accountId")
    .select<{ accountId: string; minutes: number }[]>(
      "projects.accountId",
      knex.raw(`${BILLABLE_TEST_MINUTES_SQL} as minutes`),
    );
  return new Map(rows.map((row) => [row.accountId, row.minutes]));
}
