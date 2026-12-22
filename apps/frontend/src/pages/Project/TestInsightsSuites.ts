import { formatDate } from "@argos/util/date-format";

import type { ProjectTestInsights_ProjectQuery } from "@/gql/graphql";
import { formatList } from "@/util/intl";

export type TestSuite = NonNullable<
  ProjectTestInsights_ProjectQuery["project"]
>["testInsights"][number];

/** A suite to draw, in the color that stands for it in every chart. */
export type ChartSuite = TestSuite & { color: string };

/** A suite with runs that balanced their shards. */
export type BalancedSuite = TestSuite & {
  balancedRuns: NonNullable<TestSuite["balancedRuns"]>;
};

export function checkHasBalancedRuns<T extends TestSuite>(
  suite: T,
): suite is T & BalancedSuite {
  return suite.balancedRuns !== null;
}

/**
 * Below either, a run takes as long with balancing as without: the machines of
 * a CI vary more than that from one run to the next.
 */
const MIN_SAVING_PER_RUN_MS = 1000;
const MIN_SAVING_SHARE = 0.05;

/** The time balancing saves: negative when it costs some, 0 when negligible. */
export function getSavingMs(input: {
  durationMs: number;
  durationWithoutBalancingMs: number;
}) {
  const { durationMs, durationWithoutBalancingMs } = input;
  const savingMs = durationWithoutBalancingMs - durationMs;
  const min = Math.max(
    MIN_SAVING_PER_RUN_MS,
    durationWithoutBalancingMs * MIN_SAVING_SHARE,
  );
  return Math.abs(savingMs) < min ? 0 : savingMs;
}

/**
 * The time balancing saves a median run of a suite. Every figure and chart that
 * shows a saving asks it first: runs of a suite it doesn't speed up vary both
 * ways, and those that went faster would read as a gain.
 */
export function getSuiteSavingMs(suite: TestSuite) {
  return suite.balancedRuns ? getSavingMs(suite.balancedRuns) : 0;
}

/** The days since the first run: a new project has few. */
export function getDayCount(suites: TestSuite[]) {
  return Math.max(
    ...suites.map(
      ({ days }) => days.length - days.findIndex((day) => day.runCount > 0),
    ),
  );
}

/** "e2e suite", "e2e and unit suites". */
export function formatSuites(names: string[]) {
  return `${formatList(names)} ${names.length === 1 ? "suite" : "suites"}`;
}

/** In the time zone of the browser, unless the day was cut in another one. */
export function formatDay(date: Date, timeZone?: string) {
  return formatDate(date, "monthDay", {
    locale: navigator.language,
    timeZone,
  });
}
