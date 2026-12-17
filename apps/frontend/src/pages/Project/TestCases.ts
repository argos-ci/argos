import { formatDay } from "./TestInsightsSuites";

type NamedTestCase = {
  file: string;
  /** Empty for a file. */
  titlePath: string[];
  variant: string | null;
};

/** The days of stats are UTC ones, wherever they are read. */
export const STATS_TIME_ZONE = "UTC";

/** A test by its own title, or a file by its path. */
export function getTestCaseName({ titlePath, file }: NamedTestCase): string {
  return titlePath.at(-1) ?? file;
}

/**
 * What tells a test from others of the same name: its variant, its file and its
 * describe blocks. The variant is first, as the end gets truncated.
 */
export function getTestCaseContext(testCase: NamedTestCase): string {
  const { file, titlePath, variant } = testCase;
  const path = titlePath.length > 0 ? [file, ...titlePath.slice(0, -1)] : [];
  return [variant, path.filter(Boolean).join(" › ")]
    .filter(Boolean)
    .join(" · ");
}

export function formatStatsDay(day: string): string {
  return formatDay(new Date(day), STATS_TIME_ZONE);
}

/** A share of runs: rounded to a whole percent, a rare flake would read as 0%. */
export function formatRate(count: number, total: number): string {
  return (count / total).toLocaleString(undefined, {
    style: "percent",
    maximumSignificantDigits: 2,
  });
}
