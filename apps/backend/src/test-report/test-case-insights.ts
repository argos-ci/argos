import { addDays } from "@argos/util/date";

import { knex } from "@/database";
import { TestCase } from "@/database/models";

import type { TestCaseOutcome } from "./normalize";
import { getStatsDay } from "./partition";

/** The days tests are ranked on, today included. Days are UTC, as stats are. */
const RANKING_DAYS = 30;

/** The last days, whose durations are compared with those of the days before. */
const TREND_DAYS = 7;

/** The tests each ranking holds. */
const RANKING_LIMIT = 50;

/** The days of history of a test, today included: executions are kept as long. */
const HISTORY_DAYS = 90;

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
  ranking: RankingName;
  testCaseId: string;
  totalCount: number;
};

/**
 * Flaky and failing tests are ranked by count rather than by rate: the tests of
 * a suite run about as often, and a test that ran once doesn't come first.
 */
const RANKINGS = {
  slowestFiles: {
    filter: `kind = 'file' AND "meanDurationMs" IS NOT NULL`,
    order: `"meanDurationMs" DESC`,
  },
  slowestTests: {
    filter: `kind = 'test' AND "meanDurationMs" IS NOT NULL`,
    order: `"meanDurationMs" DESC`,
  },
  flakyTests: {
    filter: `kind = 'test' AND "flakyCount" > 0`,
    order: `"flakyCount" DESC, "runCount"`,
  },
  failingTests: {
    filter: `kind = 'test' AND "failedCount" > 0`,
    order: `"failedCount" DESC, "runCount"`,
  },
};

type RankingName = keyof typeof RANKINGS;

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
 * The slowest, flaky and failing tests of a project over the last 30 days. One
 * query for all of them: what costs is reading the stats of every test.
 */
export async function getTestCaseRankings(input: {
  projectId: string;
  suite: string | null;
  variant: string | null;
  now?: Date;
}): Promise<Record<RankingName, Ranking>> {
  const { projectId, suite, variant, now = new Date() } = input;
  const recent = "date >= :recentFrom::date";
  // Lateral, to read the stats of this project only: joined, Postgres scans
  // those of every project.
  const { rows } = await knex.raw<{ rows: RankingRow[] }>(
    `
    WITH stats AS MATERIALIZED (
      SELECT test_cases.id, test_cases.kind, totals.*
      FROM test_cases
      CROSS JOIN LATERAL (
        SELECT
          sum(passed + failed + flaky)::int AS "runCount",
          sum(failed)::int AS "failedCount",
          sum(flaky)::int AS "flakyCount",
          round(${getMeanDurationSql()})::int AS "meanDurationMs",
          (${getMeanDurationSql(recent)}
            / nullif(${getMeanDurationSql(`NOT ${recent}`)}, 0) - 1)::float8
            AS "durationChange",
          max(date) FILTER (WHERE failed > 0) AS "lastFailedOn",
          max(date) FILTER (WHERE flaky > 0) AS "lastFlakyOn"
        FROM test_case_daily_stats
        WHERE "testCaseId" = test_cases.id
          AND date >= :from::date
          AND date <= :to::date
        HAVING sum(passed + failed + flaky) > 0
      ) totals
      WHERE ${getTestCasesSql(suite)}
        ${variant === null ? "" : "AND test_cases.variant = :variant"}
    ), rankings AS (
      ${Object.entries(RANKINGS)
        .map(
          ([name, { filter, order }]) => `(
            SELECT
              '${name}' AS ranking,
              row_number() OVER (ORDER BY ${order}, id) AS rank,
              (count(*) OVER ())::int AS "totalCount",
              stats.*
            FROM stats
            WHERE ${filter}
            ORDER BY rank
            LIMIT ${RANKING_LIMIT}
          )`,
        )
        .join(" UNION ALL ")}
    )
    SELECT
      ranking,
      "totalCount",
      id AS "testCaseId",
      "runCount",
      "failedCount",
      "flakyCount",
      "meanDurationMs",
      "durationChange",
      "lastFailedOn"::timestamp AT TIME ZONE 'UTC' AS "lastFailedOn",
      "lastFlakyOn"::timestamp AT TIME ZONE 'UTC' AS "lastFlakyOn"
    FROM rankings
    ORDER BY ranking, rank
    `,
    {
      projectId,
      from: getFirstDay(now, RANKING_DAYS),
      recentFrom: getFirstDay(now, TREND_DAYS),
      to: getStatsDay(now),
      ...(suite === null ? {} : { suite }),
      ...(variant === null ? {} : { variant }),
    },
  );

  const testCases = new Map(
    (
      await TestCase.query().findByIds(
        Array.from(new Set(rows.map((row) => row.testCaseId))),
      )
    ).map((testCase) => [testCase.id, testCase]),
  );
  const getRanking = (name: RankingName): Ranking => {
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
  return {
    slowestFiles: getRanking("slowestFiles"),
    slowestTests: getRanking("slowestTests"),
    flakyTests: getRanking("flakyTests"),
    failingTests: getRanking("failingTests"),
  };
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
    {
      projectId,
      from: getFirstDay(now, RANKING_DAYS),
      ...(suite === null ? {} : { suite }),
    },
  );
  return rows.map((row) => row.variant);
}

type TestCaseDay = {
  date: Date;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  skippedCount: number;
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
      coalesce(stats.passed, 0) AS "passedCount",
      coalesce(stats.failed, 0) AS "failedCount",
      coalesce(stats.flaky, 0) AS "flakyCount",
      coalesce(stats.skipped, 0) AS "skippedCount",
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
      from: getFirstDay(now, HISTORY_DAYS),
      to: getStatsDay(now),
    },
  );
  return rows;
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
      `${getFirstDay(now, HISTORY_DAYS)}T00:00:00Z`,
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
