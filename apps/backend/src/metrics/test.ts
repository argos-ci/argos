import { assertNever } from "@argos/util/assertNever";
import { addDays, addHours, startOfDay } from "@argos/util/date";
import * as Sentry from "@sentry/node";

import { knex } from "@/database";
import { IMetricsPeriod } from "@/graphql/__generated__/resolver-types";

/**
 * Upsert the test stats for a date and a file.
 */
export async function upsertTestStats(input: {
  /**
   * Test ID to update.
   */
  testId: string;
  /**
   * Date to use (usually the screenshot diff created date).
   */
  date: Date;

  /**
   * Change (if diff is a change)
   */
  change: {
    /**
     * File id to process.
     */
    fileId: string;

    /**
     * Fingerprint of file.
     */
    fingerprint: string;
  } | null;
}) {
  return Sentry.startSpan(
    {
      name: "upsertTestStats",
      attributes: {
        "argos.test.id": input.testId,
        "argos.test_stats.has_change": Boolean(input.change),
      },
    },
    async () => {
      const { date, change, testId } = input;
      const promises: Promise<void>[] = [];
      const dayISODate = startOfDay(date).toISOString();

      if (change) {
        promises.push(
          (async () => {
            await knex.raw(
              `
            INSERT INTO test_stats_fingerprints ("testId", "fingerprint", "date", "value")
            VALUES (:testId, :fingerprint, :date, 1)
            ON CONFLICT ("testId", "fingerprint", "date") DO
            UPDATE SET value = test_stats_fingerprints.value + 1`,
              {
                testId,
                fingerprint: change.fingerprint,
                date: dayISODate,
              },
            );
          })(),
        );
      }

      promises.push(
        (async () => {
          await knex.raw(
            `
    INSERT INTO test_stats_builds ("testId", "date", "value")
    VALUES (:testId, :date, 1)
    ON CONFLICT ("testId", "date") DO
    UPDATE SET value = test_stats_builds.value + 1`,
            {
              testId,
              date: dayISODate,
            },
          );
        })(),
      );

      await Promise.all(promises);
    },
  );
}

export type TestMetricsCounts = {
  total: number;
  changes: number;
  uniqueChanges: number;
};

export type TestAllMetrics = TestMetricsCounts & {
  stability: number;
  consistency: number;
  flakiness: number;
};

/**
 * Derive the rates displayed on the Visual tests pages from the raw counts.
 *
 * This is the single definition of the formula: every flakiness a client sees
 * comes from here, and `queryActiveTests` mirrors it in SQL to sort by flakiness
 * (see `TEST_METRICS_LATERAL`). Keep the two in sync — including the
 * intermediate rounding, otherwise a list can be ordered by a flakiness that
 * differs from the one shown on the row.
 *
 * They still part ways on exact midpoints: Postgres rounds `numeric` half away
 * from zero, while a value like 0.575 is not representable in binary floating
 * point and lands just under. That is a one-cent difference in the sort key of
 * tied rows, not in the value served.
 */
export function computeTestMetrics(counts: TestMetricsCounts): TestAllMetrics {
  const { total, changes, uniqueChanges } = counts;

  const stability =
    changes > 0 ? Math.round((1 - changes / total) * 100) / 100 : 1;

  const consistency =
    changes > 0
      ? uniqueChanges > 0
        ? Math.round((uniqueChanges / changes) * 100) / 100
        : 0
      : 1;

  const flakiness = Math.round((1 - (stability + consistency) / 2) * 100) / 100;

  return { total, changes, uniqueChanges, stability, consistency, flakiness };
}

/**
 * Get the changes metrics for a test.
 */
export async function getTestAllMetrics(
  testIds: string[],
  options: {
    from?: Date | undefined;
    to?: Date | undefined;
  },
): Promise<TestAllMetrics[]> {
  return Sentry.startSpan(
    {
      name: "getTestAllMetrics",
      attributes: { "argos.test.count": testIds.length },
    },
    () => queryTestAllMetrics(testIds, options),
  );
}

async function queryTestAllMetrics(
  testIds: string[],
  options: {
    from?: Date | undefined;
    to?: Date | undefined;
  },
): Promise<TestAllMetrics[]> {
  const { from = new Date(), to = new Date() } = options;

  const totalQuery = `
    select "testId", sum(value) as total from test_stats_builds
    where "testId" = ANY(:testIds)
      and "date" >= :from::timestamp
      and "date" < :to::timestamp
    group by "testId"
  `;

  // Aggregating per fingerprint first, then per test, keeps this to a single
  // pass over the period. The previous shape ran a correlated `count(*)` for
  // every `(testId, fingerprint, date)` row just to learn whether that
  // fingerprint appeared on exactly one day — one extra index scan per row.
  const changesQuery = `
    with fp_agg as (
      select
        tsf."testId",
        tsf."fingerprint",
        sum(tsf.value) as changes_value,
        count(*) as fp_count
      from test_stats_fingerprints tsf
      where tsf."testId" = any(:testIds)
        and tsf."date" >= :from::timestamp
        and tsf."date" < :to::timestamp
      group by tsf."testId", tsf."fingerprint"
    )
    select
      "testId",
      sum(changes_value) as changes,
      count(*) filter (where fp_count = 1) as "uniqueChanges"
    from fp_agg
    group by "testId"
  `;

  const fromISOString = from.toISOString();
  const toISOString = to.toISOString();

  const [totalResult, changesResult] = await Promise.all([
    knex.raw<{
      rows: {
        testId: string;
        total: string;
      }[];
    }>(totalQuery, {
      testIds,
      from: fromISOString,
      to: toISOString,
    }),
    knex.raw<{
      rows: {
        testId: string;
        changes: string;
        uniqueChanges: string;
      }[];
    }>(changesQuery, {
      testIds,
      from: fromISOString,
      to: toISOString,
    }),
  ]);

  // Map for fast lookup
  const totalRowsByTestId = Object.fromEntries(
    totalResult.rows.map((row) => [row.testId, { total: Number(row.total) }]),
  );
  const changesRowsByTestId = Object.fromEntries(
    changesResult.rows.map((row) => [
      row.testId,
      {
        changes: Number(row.changes),
        uniqueChanges: Number(row.uniqueChanges),
      },
    ]),
  );

  // Keep result order same as input
  return testIds.map((testId) => {
    const data = {
      changes: 0,
      total: 0,
      uniqueChanges: 0,
      ...totalRowsByTestId[testId],
      ...changesRowsByTestId[testId],
    };
    return computeTestMetrics({
      total: Number(data.total),
      changes: Number(data.changes),
      uniqueChanges: Number(data.uniqueChanges),
    });
  });
}

/**
 * Get the total number of occurrences for a set of test changes (each a
 * `testId` + `fingerprint` pair) over a period. Occurrences are read from the
 * daily-bucketed `test_stats_fingerprints` table.
 *
 * Returns a result aligned to the input order (`0` when a change has no
 * recorded occurrence in the period).
 *
 * `testId` is compared as a bigint: cast to text, it can't use the index on
 * `(testId, date)` and the query reads the whole table.
 */
export async function getChangesTotalOccurrences(
  changes: { testId: string; fingerprint: string }[],
  options: { from?: Date | undefined },
): Promise<number[]> {
  if (changes.length === 0) {
    return [];
  }

  const { from = new Date(0) } = options;

  const result = await knex.raw<{
    rows: { testId: string; fingerprint: string; total: string }[];
  }>(
    `
    SELECT tsf."testId", tsf."fingerprint", sum(tsf.value) as total
    FROM test_stats_fingerprints tsf
    WHERE (tsf."testId", tsf."fingerprint") IN (
      SELECT * FROM unnest(:testIds::bigint[], :fingerprints::text[]) AS t("testId", "fingerprint")
    )
      AND tsf."date" >= :from::timestamp
    GROUP BY tsf."testId", tsf."fingerprint"
    `,
    {
      testIds: changes.map((change) => change.testId),
      fingerprints: changes.map((change) => change.fingerprint),
      from: from.toISOString(),
    },
  );

  const totalByKey = new Map(
    result.rows.map((row) => [
      `${row.testId}|${row.fingerprint}`,
      Number(row.total),
    ]),
  );

  return changes.map(
    (change) => totalByKey.get(`${change.testId}|${change.fingerprint}`) ?? 0,
  );
}

/** The key of a test change, the same for every diff of it. */
export function getChangeKey(testId: string, fingerprint: string): string {
  return `${testId}|${fingerprint}`;
}

/**
 * The changes of diffs (a diff with both a test and a fingerprint), each once.
 */
export function getDiffsChanges(
  diffs: { testId: string | null; fingerprint: string | null }[],
): { testId: string; fingerprint: string }[] {
  const changesByKey = new Map<
    string,
    { testId: string; fingerprint: string }
  >();
  for (const { testId, fingerprint } of diffs) {
    if (testId && fingerprint) {
      changesByKey.set(getChangeKey(testId, fingerprint), {
        testId,
        fingerprint,
      });
    }
  }
  return [...changesByKey.values()];
}

/**
 * The metrics of the diffs' tests and the occurrences of their changes over a
 * period: what tells whether a change is flaky.
 */
export async function getDiffsMetrics(
  diffs: { testId: string | null; fingerprint: string | null }[],
  options: { from: Date },
) {
  const testIds = [...new Set(diffs.flatMap((diff) => diff.testId ?? []))];
  const changes = getDiffsChanges(diffs);
  const [metrics, occurrences] = await Promise.all([
    getTestAllMetrics(testIds, options),
    getChangesTotalOccurrences(changes, options),
  ]);
  return {
    metricsByTestId: new Map(
      testIds.map((testId, index) => [testId, metrics[index]]),
    ),
    occurrencesByChangeKey: new Map(
      changes.map((change, index) => [
        getChangeKey(change.testId, change.fingerprint),
        occurrences[index] ?? 0,
      ]),
    ),
  };
}

/**
 * Get the changes metrics for a test.
 */
export async function getTestSeriesMetrics(input: {
  testId: string;
  from?: Date | undefined;
  to?: Date | undefined;
}) {
  const { testId, from = new Date(0), to = new Date() } = input;
  const tickDistance = getTickDistance(from, to);

  const seriesQuery = `
  WITH aggregated AS (
    SELECT
      to_timestamp(
        FLOOR(EXTRACT(EPOCH FROM sd."createdAt") / EXTRACT(EPOCH FROM :tick::interval)) * EXTRACT(EPOCH FROM :tick::interval)
      ) AT TIME ZONE 'UTC' AS date,
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE sd."score" > 0) AS changes,
      COUNT(*) FILTER (
        WHERE sd."score" > 0 and not exists (
          SELECT 1 FROM screenshot_diffs sd2
          JOIN builds b2 ON sd2."buildId" = b2.id
          WHERE sd2."fileId" = sd."fileId"
            AND sd2."testId" = sd."testId"
            AND sd2."buildId" != sd."buildId"
            AND b2.type = 'reference'
        )
      ) AS "uniqueChanges"
    FROM screenshot_diffs sd
    JOIN builds b ON sd."buildId" = b.id
    WHERE sd."testId" = :testId
      AND sd."createdAt" >= :from
      AND sd."createdAt" < :to
      AND b.type = 'reference'
    GROUP BY date
  ),
  series AS (
    SELECT generate_series(
      to_timestamp(
        FLOOR(EXTRACT(EPOCH FROM :from::timestamp) / EXTRACT(EPOCH FROM :tick::interval)) * EXTRACT(EPOCH FROM :tick::interval)
      ) AT TIME ZONE 'UTC',
      :to,
      :tick::interval
    ) AS date
  )
  SELECT
    s.date,
    COALESCE(a.total, 0) AS total,
    COALESCE(a.changes, 0) AS changes,
    COALESCE(a."uniqueChanges", 0) AS "uniqueChanges"
  FROM series s
  LEFT JOIN aggregated a ON s.date = a.date
  ORDER BY s.date
`;

  const fromISOString = from.toISOString();
  const toISOString = to.toISOString();

  // `COUNT(*)` is a bigint, which `pg` returns as a string.
  const seriesResult = await knex.raw<{
    rows: {
      date: number;
      total: string;
      changes: string;
      uniqueChanges: string;
    }[];
  }>(seriesQuery, {
    testId,
    from: fromISOString,
    to: toISOString,
    tick: tickDistance,
  });

  const series = seriesResult.rows.map((row) => ({
    ts: row.date,
    total: Number(row.total),
    changes: Number(row.changes),
    uniqueChanges: Number(row.uniqueChanges),
  }));

  return series;
}

/**
 * Get the distance between two points in time.
 */
function getTickDistance(from: Date, to: Date) {
  const diff = to.getTime() - from.getTime();

  // 1 day (72 points)
  if (diff <= 24 * 60 * 60 * 1000) {
    return "20 minutes";
  }

  // 3 days (72 points)
  if (diff <= 3 * 24 * 60 * 60 * 1000) {
    return "1 hour";
  }

  // 7 days (84 points)
  if (diff <= 7 * 24 * 60 * 60 * 1000) {
    return "2 hours";
  }

  // 14 days (84 points)
  if (diff <= 14 * 24 * 60 * 60 * 1000) {
    return "4 hours";
  }

  // 30 days (60 points)
  if (diff <= 31 * 24 * 60 * 60 * 1000) {
    return "12 hours";
  }

  // 90 days (90 points)
  if (diff <= 91 * 24 * 60 * 60 * 1000) {
    return "1 day";
  }

  return "1 year";
}

export function getStartDateFromPeriod(period: IMetricsPeriod | null): Date {
  const now = new Date();
  switch (period) {
    case IMetricsPeriod.Last_24Hours:
      return addHours(now, -24);
    case IMetricsPeriod.Last_3Days:
      return startOfDay(addDays(now, -3));
    case IMetricsPeriod.Last_7Days:
      return startOfDay(addDays(now, -7));
    case IMetricsPeriod.Last_30Days:
      return startOfDay(addDays(now, -30));
    case IMetricsPeriod.Last_90Days:
      return startOfDay(addDays(now, -90));
    case null:
      return new Date(0); // Default to epoch if no period is specified
    default:
      assertNever(period, `Unknown period: ${period}`);
  }
}
