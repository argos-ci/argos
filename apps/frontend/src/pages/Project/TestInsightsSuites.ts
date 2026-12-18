import { formatDate } from "@argos/util/date-format";

import type { ProjectTestInsights_ProjectQuery } from "@/gql/graphql";
import { formatList } from "@/util/intl";

export type TestSuite = NonNullable<
  ProjectTestInsights_ProjectQuery["project"]
>["testInsights"][number];

/** A suite to draw, in the color that stands for it in every chart. */
export type ChartSuite = TestSuite & { color: string };

/** Below this, a run takes as long with balancing as without. */
export const MIN_SAVING_PER_RUN_MS = 1000;

/** The time balancing saved: negative when it cost some, 0 when negligible. */
export function getSavingMs(input: {
  durationMs: number;
  durationWithoutBalancingMs: number;
}) {
  const savingMs = input.durationWithoutBalancingMs - input.durationMs;
  return Math.abs(savingMs) < MIN_SAVING_PER_RUN_MS ? 0 : savingMs;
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
