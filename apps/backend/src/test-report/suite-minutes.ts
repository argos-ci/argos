import { invariant } from "@argos/util/invariant";
import { sumBy } from "lodash-es";

import { knex } from "@/database";
import {
  Project,
  type Account,
  type FreeTestMinutesReason,
  type TestRunBillingVerdict,
} from "@/database/models";

/** Why test minutes are free, in the order a suite goes through them. */
export const FREE_TEST_MINUTES_REASONS = [
  "not_balanced",
  "first_runs",
  "low_gain",
] as const satisfies FreeTestMinutesReason[];

/** What a suite of an account used over a period, or those it can't name. */
export type SuiteTestMinutes = {
  /**
   * Null on the row that adds up the suites of the projects deleted since and
   * of those the viewer can't see, as is the suite.
   */
  project: Project | null;
  suite: string | null;
  /** The minutes that count toward the usage of the account. */
  testMinutes: number;
  /** The others, by reason. Empty when the suite has none. */
  freeTestMinutes: { reason: FreeTestMinutesReason; testMinutes: number }[];
};

type SuiteRow = {
  projectId: string;
  suite: string | null;
  verdict: TestRunBillingVerdict;
  testDurationMs: number;
};

/** Whole minutes, as the total of the account counts them. */
function toMinutes(rows: SuiteRow[]): number {
  return Math.floor(sumBy(rows, "testDurationMs") / 60_000);
}

async function getSuiteRows(input: {
  accountId: string;
  from: Date;
  to: Date;
}): Promise<SuiteRow[]> {
  const { rows } = await knex.raw<{ rows: SuiteRow[] }>(
    `
    SELECT
      usage."projectId",
      usage.suite,
      'billable' AS verdict,
      sum(usage."testDurationMs")::float8 AS "testDurationMs"
    FROM billable_test_run_usage usage
    JOIN projects ON projects.id = usage."projectId"
    WHERE projects."accountId" = :accountId
      AND usage."ranAt" >= :from
      AND usage."ranAt" < :to
    GROUP BY 1, 2
    UNION ALL
    -- Free runs are not counted anywhere: their minutes are those of the runs
    -- retention kept, 90 days of them.
    SELECT
      runs."projectId",
      runs.name,
      runs."billingVerdict"::text,
      sum(shards."testDurationMs")::float8
    FROM test_runs runs
    JOIN projects ON projects.id = runs."projectId"
    JOIN test_run_shards shards ON shards."testRunId" = runs.id
    WHERE projects."accountId" = :accountId
      AND runs."createdAt" >= :from
      AND runs."createdAt" < :to
      AND runs."billingVerdict" <> 'billable'
    GROUP BY 1, 2, 3
    `,
    {
      accountId: input.accountId,
      from: input.from.toISOString(),
      to: input.to.toISOString(),
    },
  );
  return rows;
}

/**
 * The test minutes of an account over its current period, by suite: those that
 * count first, then the free ones. Each suite drops its started minute, so they
 * can add up to less than the total of the account.
 */
export async function getSuiteTestMinutes(input: {
  account: Account;
  /** Null when the viewer may see every project. */
  visibleProjectIds: string[] | null;
}): Promise<SuiteTestMinutes[]> {
  const { account, visibleProjectIds } = input;
  const { startDate, endDate } = await account
    .$getSubscriptionManager()
    .getCurrentPeriod();
  const rows = await getSuiteRows({
    accountId: account.id,
    from: startDate,
    to: endDate,
  });
  const projectIds = [...new Set(rows.map((row) => row.projectId))];
  const projects = await Project.queryNotDeleted().findByIds(
    visibleProjectIds
      ? projectIds.filter((id) => visibleProjectIds.includes(id))
      : projectIds,
  );
  const projectsById = new Map(
    projects.map((project) => [project.id, project]),
  );

  const suites = Map.groupBy(rows, (row) =>
    projectsById.has(row.projectId)
      ? JSON.stringify([row.projectId, row.suite])
      : null,
  );
  return Array.from(suites, ([key, suiteRows]): SuiteTestMinutes => {
    const [first] = suiteRows;
    invariant(first, "A group has at least a row");
    const byVerdict = Map.groupBy(suiteRows, (row) => row.verdict);
    return {
      project: projectsById.get(first.projectId) ?? null,
      suite: key === null ? null : first.suite,
      testMinutes: toMinutes(byVerdict.get("billable") ?? []),
      freeTestMinutes: FREE_TEST_MINUTES_REASONS.flatMap((reason) => {
        const reasonRows = byVerdict.get(reason);
        return reasonRows
          ? [{ reason, testMinutes: toMinutes(reasonRows) }]
          : [];
      }),
    };
  }).toSorted(
    (a, b) =>
      b.testMinutes - a.testMinutes ||
      sumBy(b.freeTestMinutes, "testMinutes") -
        sumBy(a.freeTestMinutes, "testMinutes"),
  );
}
