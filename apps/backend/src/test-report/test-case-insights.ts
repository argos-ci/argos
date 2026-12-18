import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { TestCase, type TestCaseKind } from "@/database/models";

import { PERIOD_DAYS } from "./insights";
import type { TestCaseOutcome } from "./normalize";
import { getStatsDay } from "./partition";
import { RUN_RETENTION_DAYS } from "./retention";

/** The last days, whose durations are compared with those of the days before. */
export const TREND_DAYS = 7;

export const RANKING_LIMIT = 50;

/** The first of the last days, today included. Days are UTC, as stats are. */
function getFirstDay(now: Date, dayCount: number): string {
  return getStatsDay(addDays(now, 1 - dayCount));
}

type RankedTestCase = {
  testCase: TestCase;
  runCount: number;
  failedCount: number;
  flakyCount: number;
  meanDurationMs: number | null;
  durationChange: number | null;
  lastFailedOn: Date | null;
  lastFlakyOn: Date | null;
};

type Ranking = {
  /** Every test that could be ranked, past the ones returned. */
  totalCount: number;
  items: RankedTestCase[];
};

type RankingRow = Omit<RankedTestCase, "testCase"> & {
  ranking: TestCaseRankingName;
  testCaseId: string;
  totalCount: number;
};

const RANKING_NAMES = [
  "slowestFiles",
  "slowestTests",
  "flakyTests",
  "failingTests",
] as const;

export type TestCaseRankingName = (typeof RANKING_NAMES)[number];

/**
 * Flaky and failing tests are ranked by count rather than by rate: the tests of
 * a suite run about as often, and a test that ran once doesn't come first.
 */
const RANKINGS: Record<
  TestCaseRankingName,
  { kind: TestCaseKind; filter: string; order: string }
> = {
  slowestFiles: {
    kind: "file",
    filter: `"meanDurationMs" IS NOT NULL`,
    order: `"meanDurationMs" DESC`,
  },
  slowestTests: {
    kind: "test",
    filter: `"meanDurationMs" IS NOT NULL`,
    order: `"meanDurationMs" DESC`,
  },
  flakyTests: {
    kind: "test",
    filter: `"flakyCount" > 0`,
    order: `"flakyCount" DESC, "runCount"`,
  },
  failingTests: {
    kind: "test",
    filter: `"failedCount" > 0`,
    order: `"failedCount" DESC, "runCount"`,
  },
};

type RankingInput = {
  projectId: string;
  suite: string | null;
  variant: string | null;
  now?: Date;
};

/** The mean duration of the runs that passed on their first attempt. */
function getMeanDurationSql(filter = "true") {
  return `(sum("durationSumMs") FILTER (WHERE ${filter}) / nullif(sum("durationCount") FILTER (WHERE ${filter}), 0))`;
}

/** The test cases of a project, of one of its suites when asked for. */
function getTestCasesSql(suite: string | null) {
  return `test_cases."projectId" = :projectId ${
    suite === null
      ? ""
      : `AND EXISTS (
          SELECT 1 FROM test_case_suites
          WHERE "projectId" = :projectId
            AND suite = :suite
            AND "testCaseId" = test_cases.id
        )`
  }`;
}

/**
 * Rank the tests of the last 30 days the ways asked, in one query: what costs
 * is reading the stats of every test.
 */
async function queryRankings(
  names: readonly TestCaseRankingName[],
  input: RankingInput,
): Promise<(name: TestCaseRankingName) => Ranking> {
  const { projectId, suite, variant, now = new Date() } = input;
  const kinds = Array.from(new Set(names.map((name) => RANKINGS[name].kind)));
  const recent = "date >= :recentFrom::date";
  const getStatsSql = (testCaseId: string) => `
    FROM test_case_daily_stats
    WHERE "testCaseId" = ${testCaseId}
      AND date >= :from::date
      AND date <= :to::date`;
  // Lateral, to read the stats of this project only: joined, Postgres scans
  // those of every project. Only for the kinds ranked: there are far fewer
  // files than tests. The stats that don't rank tests are read last, for the
  // few that are returned.
  const { rows } = await knex.raw<{ rows: RankingRow[] }>(
    `
    WITH stats AS MATERIALIZED (
      SELECT test_cases.id AS "testCaseId", test_cases.kind, totals.*
      FROM test_cases
      CROSS JOIN LATERAL (
        SELECT
          sum(passed + failed + flaky)::int AS "runCount",
          sum(failed)::int AS "failedCount",
          sum(flaky)::int AS "flakyCount",
          round(${getMeanDurationSql()})::int AS "meanDurationMs"
        ${getStatsSql("test_cases.id")}
        HAVING sum(passed + failed + flaky) > 0
      ) totals
      WHERE ${getTestCasesSql(suite)}
        AND test_cases.kind IN (${kinds.map((kind) => `'${kind}'`).join(", ")})
        ${variant === null ? "" : "AND test_cases.variant = :variant"}
    ), ranked AS (
      ${names
        .map((name) => {
          const { kind, filter, order } = RANKINGS[name];
          return `(
            SELECT
              '${name}' AS ranking,
              row_number() OVER (ORDER BY ${order}, "testCaseId") AS rank,
              (count(*) OVER ())::int AS "totalCount",
              stats.*
            FROM stats
            WHERE kind = '${kind}' AND ${filter}
            ORDER BY rank
            LIMIT ${RANKING_LIMIT}
          )`;
        })
        .join(" UNION ALL ")}
    )
    SELECT *
    FROM ranked
    CROSS JOIN LATERAL (
      SELECT
        (${getMeanDurationSql(recent)}
          / nullif(${getMeanDurationSql(`NOT ${recent}`)}, 0) - 1)::float8
          AS "durationChange",
        max(date) FILTER (WHERE failed > 0)::timestamp AT TIME ZONE 'UTC'
          AS "lastFailedOn",
        max(date) FILTER (WHERE flaky > 0)::timestamp AT TIME ZONE 'UTC'
          AS "lastFlakyOn"
      ${getStatsSql(`ranked."testCaseId"`)}
    ) details
    ORDER BY rank
    `,
    {
      projectId,
      suite,
      variant,
      from: getFirstDay(now, PERIOD_DAYS),
      recentFrom: getFirstDay(now, TREND_DAYS),
      to: getStatsDay(now),
    },
  );

  const testCases = new Map(
    (
      await TestCase.query().findByIds(
        Array.from(new Set(rows.map((row) => row.testCaseId))),
      )
    ).map((testCase) => [testCase.id, testCase]),
  );
  return (name) => {
    const ranked = rows.filter((row) => row.ranking === name);
    return {
      totalCount: ranked[0]?.totalCount ?? 0,
      items: ranked.flatMap(({ testCaseId, ...stats }) => {
        // Retention may have deleted it in between.
        const testCase = testCases.get(testCaseId);
        return testCase ? [{ ...stats, testCase }] : [];
      }),
    };
  };
}

/** The slowest, flaky and failing tests of a project over the last 30 days. */
export async function getTestCaseRankings(
  input: RankingInput,
): Promise<Record<TestCaseRankingName, Ranking>> {
  const getRanking = await queryRankings(RANKING_NAMES, input);
  return {
    slowestFiles: getRanking("slowestFiles"),
    slowestTests: getRanking("slowestTests"),
    flakyTests: getRanking("flakyTests"),
    failingTests: getRanking("failingTests"),
  };
}

/** One of {@link getTestCaseRankings}, without computing the others. */
export async function getTestCaseRanking(
  input: RankingInput & { ranking: TestCaseRankingName },
): Promise<Ranking> {
  const getRanking = await queryRankings([input.ranking], input);
  return getRanking(input.ranking);
}

/** The names of the suites that ran each test, by test, those of none left out. */
export async function getTestCaseSuites(
  testCaseIds: readonly string[],
): Promise<Map<string, string[]>> {
  if (testCaseIds.length === 0) {
    return new Map();
  }
  const rows: { testCaseId: string; suite: string }[] = await knex(
    "test_case_suites",
  )
    .select("testCaseId", "suite")
    .whereIn("testCaseId", testCaseIds)
    .orderBy("suite");
  return new Map(
    Array.from(
      Map.groupBy(rows, ({ testCaseId }) => testCaseId),
      ([testCaseId, suites]) => [testCaseId, suites.map(({ suite }) => suite)],
    ),
  );
}

/**
 * The variants whose tests ran in the last 30 days. Read from files: there are
 * far fewer than tests.
 */
export async function getTestCaseVariants(input: {
  projectId: string;
  suite: string | null;
  now?: Date;
}): Promise<string[]> {
  const { projectId, suite, now = new Date() } = input;
  const { rows } = await knex.raw<{ rows: { variant: string }[] }>(
    `
    SELECT DISTINCT variant
    FROM test_cases
    WHERE ${getTestCasesSql(suite)}
      AND kind = 'file'
      AND variant IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM test_case_daily_stats
        WHERE "testCaseId" = test_cases.id AND date >= :from::date
      )
    ORDER BY variant
    `,
    { projectId, suite, from: getFirstDay(now, PERIOD_DAYS) },
  );
  return rows.map((row) => row.variant);
}

type TestCaseDay = {
  date: Date;
  runCount: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  meanDurationMs: number | null;
};

/** What a test did on each of the last 90 days, those without runs included. */
export async function getTestCaseDays(
  testCaseId: string,
  now = new Date(),
): Promise<TestCaseDay[]> {
  const { rows } = await knex.raw<{ rows: TestCaseDay[] }>(
    `
    SELECT
      series.day AT TIME ZONE 'UTC' AS date,
      coalesce(stats.passed + stats.failed + stats.flaky, 0) AS "runCount",
      coalesce(stats.passed, 0) AS "passedCount",
      coalesce(stats.failed, 0) AS "failedCount",
      coalesce(stats.flaky, 0) AS "flakyCount",
      round(stats."durationSumMs"::numeric / nullif(stats."durationCount", 0))::int
        AS "meanDurationMs"
    FROM generate_series(:from::timestamp, :to::timestamp, interval '1 day')
      AS series (day)
    LEFT JOIN test_case_daily_stats stats
      ON stats."testCaseId" = :testCaseId
      AND stats.date = series.day::date
      AND stats.date >= :from::date
      AND stats.date <= :to::date
    ORDER BY series.day
    `,
    {
      testCaseId,
      from: getFirstDay(now, RUN_RETENTION_DAYS),
      to: getStatsDay(now),
    },
  );
  return rows;
}

type TestCaseTotals = {
  runCount: number;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  meanDurationMs: number | null;
};

/** What a test did over the last 90 days: the days of {@link getTestCaseDays}, added up. */
export async function getTestCaseTotals(testCaseId: string, now = new Date()) {
  const { rows } = await knex.raw<{ rows: TestCaseTotals[] }>(
    `
    SELECT
      coalesce(sum(passed + failed + flaky), 0)::int AS "runCount",
      coalesce(sum(passed), 0)::int AS "passedCount",
      coalesce(sum(failed), 0)::int AS "failedCount",
      coalesce(sum(flaky), 0)::int AS "flakyCount",
      round(${getMeanDurationSql()})::int AS "meanDurationMs"
    FROM test_case_daily_stats
    WHERE "testCaseId" = :testCaseId
      AND date >= :from::date
      AND date <= :to::date
    `,
    {
      testCaseId,
      from: getFirstDay(now, RUN_RETENTION_DAYS),
      to: getStatsDay(now),
    },
  );
  const [totals] = rows;
  invariant(totals, "An aggregate query returned no row");
  const getRate = (count: number) =>
    totals.runCount > 0 ? count / totals.runCount : null;
  return {
    ...totals,
    failureRate: getRate(totals.failedCount),
    flakyRate: getRate(totals.flakyCount),
  };
}

type TestCaseExecution = {
  id: string;
  createdAt: Date;
  outcome: TestCaseOutcome;
  attempts: number;
  durationMs: number;
  suite: string;
  branch: string;
  commit: string;
  ciProvider: string | null;
  runId: string | null;
  runAttempt: number | null;
};

/** The runs of a test over the last 90 days, the latest first. */
export async function getTestCaseExecutions(input: {
  testCaseId: string;
  outcome: TestCaseOutcome | null;
  after: number;
  first: number;
  now?: Date;
}): Promise<{ total: number; results: TestCaseExecution[] }> {
  const { testCaseId, outcome, after, first, now = new Date() } = input;
  const query = knex("test_case_executions as executions")
    .where("executions.testCaseId", testCaseId)
    .where(
      "executions.createdAt",
      ">=",
      `${getFirstDay(now, RUN_RETENTION_DAYS)}T00:00:00Z`,
    );
  if (outcome) {
    query.where("executions.outcome", outcome);
  }
  const [count, results] = await Promise.all([
    query.clone().count({ count: "*" }).first(),
    query
      .clone()
      .join(
        "test_run_shards as shards",
        "shards.id",
        "executions.testRunShardId",
      )
      .join("test_runs as runs", "runs.id", "shards.testRunId")
      .select<TestCaseExecution[]>(
        knex.raw(
          `executions."testCaseId" || '-' || executions."testRunShardId" || '-' || executions."repeatIndex" AS id`,
        ),
        "executions.createdAt",
        "executions.outcome",
        "executions.attempts",
        "executions.durationMs",
        "runs.name as suite",
        "runs.branch",
        "runs.commit",
        "runs.ciProvider",
        "runs.runId",
        "runs.runAttempt",
      )
      .orderBy([
        { column: "executions.createdAt", order: "desc" },
        { column: "executions.testRunShardId", order: "desc" },
        { column: "executions.repeatIndex", order: "desc" },
      ])
      .limit(first)
      .offset(after),
  ]);
  return { total: Number(count?.count ?? 0), results };
}
