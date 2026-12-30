import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import type { ShardSplit, TestRunBalancing } from "@/database/models";
import { queryInTimeZone } from "@/metrics/time-zone";

import {
  BALANCED_RUN_SQL,
  getFastestShardSql,
  REPRESENTATIVE_RUN_SQL,
} from "./analysis";

/** The days the insights cover, today included. */
export const PERIOD_DAYS = 30;

/** The sharded runs of a suite whose shards are compared. */
const SHARDED_RUN_LIMIT = 30;

type TestInsightsInput = {
  projectId: string;
  /** The suite to keep, all of them when undefined. */
  suite?: string | undefined;
  /** IANA time zone days and months are cut in. */
  timeZone: string;
  now?: Date;
};

type DayInsights = {
  date: Date;
  runCount: number;
  durationMs: number | null;
  durationWithoutBalancingMs: number | null;
  durationWithBalancingMs: number | null;
};

type ShardedRun = {
  id: string;
  createdAt: Date;
  branch: string;
  commit: string;
  balanced: boolean;
  fastestShardMs: number;
  slowestShardMs: number;
  durationWithoutBalancingMs: number;
};

type MeasuredRuns = { count: number; durationMs: number };

type SuiteTotals = {
  name: string;
  framework: string;
  runCount: number;
  medianDurationMs: number | null;
  /** Whether some run of the period balanced its shards. */
  balanced: boolean;
  /** The runs of the period that balanced and could be estimated. */
  balancedRuns:
    | (MeasuredRuns & {
        /** The same runs, had they not balanced. */
        durationWithoutBalancingMs: number;
      })
    | null;
  /** The runs of several shards that didn't, and could be estimated. */
  unbalancedRuns:
    | (MeasuredRuns & {
        /** The same runs, had they balanced. */
        durationWithBalancingMs: number;
      })
    | null;
  /** When a run first balanced its shards, before the period or in it. */
  balancedSince: Date | null;
  /** The runs of the period measured before that one. */
  runsBeforeBalancing: MeasuredRuns | null;
  savedThisMonthMs: number;
  /** What balancing would have saved the runs that could be estimated. */
  potentialSavingMs: number;
  potentialSavingRunCount: number;
};

type SuiteTestCounts = {
  testCount: number;
  flakyTestCount: number;
};

/** A median run of each kind, shard by shard. */
type SuiteShardSplits = {
  balancing: TestRunBalancing;
  shards: ShardSplit[];
};

type WithShards<T> = T extends null ? null : T & { shards: ShardSplit[] };

type SuiteInsights = Omit<SuiteTotals, "balancedRuns" | "unbalancedRuns"> &
  SuiteTestCounts & {
    balancedRuns: WithShards<SuiteTotals["balancedRuns"]>;
    unbalancedRuns: WithShards<SuiteTotals["unbalancedRuns"]>;
    days: DayInsights[];
    shardedRuns: ShardedRun[];
  };

/** What the rows of a query are about, for it to cover every suite at once. */
type OfSuite<T> = T & { suite: string };

const FIRST_DAY_SQL = `(date_trunc('day', :now::timestamptz AT TIME ZONE :timeZone) - interval '${PERIOD_DAYS - 1} days')`;
const PERIOD_START_SQL = `(${FIRST_DAY_SQL} AT TIME ZONE :timeZone)`;
const MONTH_START_SQL = `(date_trunc('month', :now::timestamptz AT TIME ZONE :timeZone) AT TIME ZONE :timeZone)`;
const SUITE_SQL = `(:suite::text IS NULL OR test_runs.name = :suite)`;

/**
 * What balancing changes to a run that did, or didn't. The saving is null for a
 * run balancing can't change, such as one of a single shard, and for the first
 * of a suite: they count as taking as long either way.
 */
function getSavingSql(balancing: "on" | "off") {
  return `(CASE WHEN balancing = '${balancing}' THEN coalesce("balancingSavingMs", 0) ELSE 0 END)`;
}

function getMedianSql(value: string, filter = REPRESENTATIVE_RUN_SQL) {
  return `(round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ${value}) FILTER (WHERE ${filter})))::int`;
}

/**
 * The median duration had runs balanced, or not: the median saving away from the
 * measured one. The median of the estimated durations is that of other runs, and
 * can say balancing costs time when it saves most runs some.
 */
function getMedianEstimateSql(
  balancing: "on" | "off",
  filter = REPRESENTATIVE_RUN_SQL,
) {
  const sign = balancing === "on" ? "+" : "-";
  return `(${getMedianSql(`"durationMs"`, filter)} ${sign} ${getMedianSql(getSavingSql(balancing), filter)})`;
}

/** Figures about some of the runs, null when there is none. */
function getRunsSql(filter: string, figures: Record<string, string>) {
  const fields = Object.entries(figures).map(
    ([name, value]) => `'${name}', ${value}`,
  );
  return `CASE WHEN bool_or(${filter}) THEN json_build_object(
    'count', count(*) FILTER (WHERE ${filter}),
    ${fields.join(", ")}
  ) END`;
}

type Bindings = {
  projectId: string;
  suite: string | null;
  timeZone: string;
  now: string;
};

async function query<T>(sql: string, bindings: Bindings): Promise<T[]> {
  const { rows } = await knex.raw<{ rows: T[] }>(sql, bindings);
  return rows;
}

/** Every suite that ran in the period, the one with the most runs first. */
function querySuites(bindings: Bindings) {
  const balancedRun = `"inPeriod" AND balancing = 'on' AND "balancingSavingMs" IS NOT NULL`;
  const unbalancedRun = `"inPeriod" AND balancing = 'off' AND "balancingSavingMs" IS NOT NULL`;
  const runBeforeBalancing = `"inPeriod" AND "createdAt" < "balancedSince" AND ${REPRESENTATIVE_RUN_SQL}`;
  // The month starts a day before the period on its 31st day.
  return query<SuiteTotals>(
    `
    WITH first_balanced_runs AS (
      SELECT name, min("createdAt") AS "balancedSince"
      FROM test_runs
      WHERE "projectId" = :projectId
        AND ${SUITE_SQL}
        AND ${BALANCED_RUN_SQL}
      GROUP BY name
    ), runs AS (
      SELECT
        test_runs.*,
        first_balanced_runs."balancedSince",
        "createdAt" >= ${PERIOD_START_SQL} AS "inPeriod",
        "createdAt" >= ${MONTH_START_SQL} AS "inMonth"
      FROM test_runs
      LEFT JOIN first_balanced_runs USING (name)
      WHERE "projectId" = :projectId
        AND ${SUITE_SQL}
        AND "createdAt" >= least(${PERIOD_START_SQL}, ${MONTH_START_SQL})
    )
    SELECT
      name,
      (array_agg(framework ORDER BY "createdAt" DESC))[1] AS framework,
      (count(*) FILTER (WHERE "inPeriod"))::int AS "runCount",
      ${getMedianSql(`"durationMs"`, `"inPeriod" AND ${REPRESENTATIVE_RUN_SQL}`)}
        AS "medianDurationMs",
      coalesce(bool_or("inPeriod" AND ${BALANCED_RUN_SQL}), false)
        AS balanced,
      ${getRunsSql(balancedRun, {
        durationMs: getMedianSql(`"durationMs"`, balancedRun),
        durationWithoutBalancingMs: getMedianEstimateSql("on", balancedRun),
      })} AS "balancedRuns",
      ${getRunsSql(unbalancedRun, {
        durationMs: getMedianSql(`"durationMs"`, unbalancedRun),
        durationWithBalancingMs: getMedianEstimateSql("off", unbalancedRun),
      })} AS "unbalancedRuns",
      min("balancedSince") AS "balancedSince",
      ${getRunsSql(runBeforeBalancing, {
        durationMs: getMedianSql(`"durationMs"`, runBeforeBalancing),
      })} AS "runsBeforeBalancing",
      coalesce(
        sum("balancingSavingMs") FILTER (WHERE "inMonth" AND balancing = 'on'),
        0
      )::float8 AS "savedThisMonthMs",
      coalesce(
        sum("balancingSavingMs") FILTER (WHERE "inPeriod" AND balancing = 'off'),
        0
      )::float8 AS "potentialSavingMs",
      (count("balancingSavingMs") FILTER (WHERE "inPeriod" AND balancing = 'off'))::int
        AS "potentialSavingRunCount"
    FROM runs
    GROUP BY name
    HAVING bool_or("inPeriod")
    ORDER BY "runCount" DESC, name
    `,
    bindings,
  );
}

/**
 * How the tests of a median run split between its shards, those that balanced
 * apart from the others. From the runs of as many shards as the latest one: a
 * shard of a run cut in three compares with none of a run cut in four.
 */
function queryShardSplits(bindings: Bindings) {
  return query<OfSuite<SuiteShardSplits>>(
    `
    SELECT
      suite,
      balancing,
      json_agg(
        json_build_object(
          'balancedMs', "balancedMs", 'unbalancedMs', "unbalancedMs"
        ) ORDER BY position
      ) AS shards
    FROM (
      SELECT
        runs.name AS suite,
        runs.balancing,
        shards.position,
        ${getMedianSql(`(shards.split->>'balancedMs')::int`, "true")}
          AS "balancedMs",
        ${getMedianSql(`(shards.split->>'unbalancedMs')::int`, "true")}
          AS "unbalancedMs"
      FROM (
        SELECT
          name,
          balancing,
          "shardSplits",
          "shardTotal",
          first_value("shardTotal") OVER (
            PARTITION BY name, balancing ORDER BY "createdAt" DESC, id DESC
          ) AS "latestShardTotal"
        FROM test_runs
        WHERE "projectId" = :projectId
          AND ${SUITE_SQL}
          AND "createdAt" >= ${PERIOD_START_SQL}
          AND "shardSplits" IS NOT NULL
      ) runs
      CROSS JOIN LATERAL jsonb_array_elements(runs."shardSplits")
        WITH ORDINALITY AS shards (split, position)
      WHERE runs."shardTotal" = runs."latestShardTotal"
      GROUP BY runs.name, runs.balancing, shards.position
    ) medians
    GROUP BY suite, balancing
    `,
    bindings,
  );
}

function queryTestCounts(bindings: Bindings) {
  // Lateral, to read the shards of this project only: joined, Postgres scans
  // those of every project when this one has many.
  return query<OfSuite<SuiteTestCounts>>(
    `
    SELECT
      test_runs.name AS suite,
      coalesce(sum(shards."testCount"), 0)::int AS "testCount",
      coalesce(sum(shards."flakyTestCount"), 0)::int AS "flakyTestCount"
    FROM test_runs
    CROSS JOIN LATERAL (
      SELECT
        sum("passedCount" + "failedCount" + "flakyCount") AS "testCount",
        sum("flakyCount") AS "flakyTestCount"
      FROM test_run_shards
      WHERE "testRunId" = test_runs.id
    ) shards
    WHERE test_runs."projectId" = :projectId
      AND ${SUITE_SQL}
      AND test_runs."createdAt" >= ${PERIOD_START_SQL}
    GROUP BY test_runs.name
    `,
    bindings,
  );
}

/** Every day of the period for each suite, those without runs included. */
function queryDays(bindings: Bindings) {
  return query<OfSuite<DayInsights>>(
    `
    WITH days AS (
      SELECT
        name,
        date_trunc('day', "createdAt" AT TIME ZONE :timeZone) AS day,
        count(*)::int AS "runCount",
        ${getMedianSql(`"durationMs"`)} AS "durationMs",
        ${getMedianEstimateSql("on")} AS "durationWithoutBalancingMs",
        ${getMedianEstimateSql("off")} AS "durationWithBalancingMs"
      FROM test_runs
      WHERE "projectId" = :projectId
        AND ${SUITE_SQL}
        AND "createdAt" >= ${PERIOD_START_SQL}
      GROUP BY name, day
    )
    SELECT
      suites.name AS suite,
      series.day AT TIME ZONE :timeZone AS date,
      coalesce(days."runCount", 0) AS "runCount",
      days."durationMs",
      days."durationWithoutBalancingMs",
      days."durationWithBalancingMs"
    FROM (SELECT DISTINCT name FROM days) suites
    CROSS JOIN generate_series(
      ${FIRST_DAY_SQL},
      :now::timestamptz AT TIME ZONE :timeZone,
      interval '1 day'
    ) AS series (day)
    LEFT JOIN days ON days.name = suites.name AND days.day = series.day
    ORDER BY series.day
    `,
    bindings,
  );
}

/** The latest runs of several shards of each suite, the oldest first. */
function queryShardedRuns(bindings: Bindings) {
  return query<OfSuite<ShardedRun>>(
    `
    SELECT
      runs.name AS suite,
      runs.id,
      runs."createdAt",
      runs.branch,
      runs.commit,
      runs.balancing = 'on' AS balanced,
      ${getFastestShardSql("runs.id")} AS "fastestShardMs",
      runs."durationMs" AS "slowestShardMs",
      "durationMs" + ${getSavingSql("on")} AS "durationWithoutBalancingMs"
    FROM (
      SELECT
        *,
        row_number() OVER (PARTITION BY name ORDER BY "createdAt" DESC, id DESC)
          AS rank
      FROM test_runs
      WHERE "projectId" = :projectId
        AND ${SUITE_SQL}
        AND "createdAt" >= ${PERIOD_START_SQL}
        AND "shardTotal" > 1
        AND ${REPRESENTATIVE_RUN_SQL}
    ) runs
    WHERE runs.rank <= ${SHARDED_RUN_LIMIT}
    ORDER BY runs."createdAt", runs.id
    `,
    bindings,
  );
}

/**
 * The test runs of a project over the last 30 days, and what balancing their
 * shards saves, or would save. By suite: they take different times, so figures
 * that mix them describe none.
 */
export async function getTestInsights(
  input: TestInsightsInput,
): Promise<SuiteInsights[]> {
  const { projectId, suite, timeZone, now = new Date() } = input;
  const bindings = {
    projectId,
    suite: suite ?? null,
    timeZone,
    now: now.toISOString(),
  };
  return queryInTimeZone(timeZone, async () => {
    const [suites, shardSplits, testCounts, days, shardedRuns] =
      await Promise.all([
        querySuites(bindings),
        queryShardSplits(bindings),
        queryTestCounts(bindings),
        queryDays(bindings),
        queryShardedRuns(bindings),
      ]);
    const testCountsBySuite = new Map(
      testCounts.map((counts) => [counts.suite, counts]),
    );
    const daysBySuite = Map.groupBy(days, ({ suite }) => suite);
    const shardedRunsBySuite = Map.groupBy(shardedRuns, ({ suite }) => suite);
    return suites.map((suite) => {
      const counts = testCountsBySuite.get(suite.name);
      const days = daysBySuite.get(suite.name);
      invariant(counts && days, "A suite that ran has no test counts or days");
      // None for runs analyzed before splits were stored.
      const getShards = (balancing: TestRunBalancing) =>
        shardSplits.find(
          (split) =>
            split.suite === suite.name && split.balancing === balancing,
        )?.shards ?? [];
      return {
        ...suite,
        balancedRuns: suite.balancedRuns && {
          ...suite.balancedRuns,
          shards: getShards("on"),
        },
        unbalancedRuns: suite.unbalancedRuns && {
          ...suite.unbalancedRuns,
          shards: getShards("off"),
        },
        testCount: counts.testCount,
        flakyTestCount: counts.flakyTestCount,
        days,
        shardedRuns: shardedRunsBySuite.get(suite.name) ?? [],
      };
    });
  });
}
