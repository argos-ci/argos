import { formatDate, formatDuration } from "@argos/util/date-format";

import { TestCaseKind } from "@/gql/graphql";

type NamedTestCase = {
  kind: TestCaseKind;
  file: string;
  titlePath: string[];
  variant: string | null;
};

/** A test by its own title, or a file by its path. */
export function getTestCaseName(testCase: NamedTestCase): string {
  return testCase.kind === TestCaseKind.File
    ? testCase.file
    : (testCase.titlePath.at(-1) ?? testCase.file);
}

/**
 * What tells a test from others of the same name: its variant, its file and its
 * describe blocks. The variant is first, as the end gets truncated.
 */
export function getTestCaseContext(testCase: NamedTestCase): string {
  const path =
    testCase.kind === TestCaseKind.File
      ? []
      : [testCase.file, ...testCase.titlePath.slice(0, -1)];
  return [testCase.variant, path.filter(Boolean).join(" › ")]
    .filter(Boolean)
    .join(" · ");
}

/** A unit test takes milliseconds, which would all read as "0s". */
export function formatTestDuration(ms: number): string {
  const rounded = Math.round(ms);
  return rounded < 1000 ? `${rounded}ms` : formatDuration(rounded);
}

/** A day of stats, counted in UTC wherever it is read. */
export function formatStatsDay(day: string): string {
  return formatDate(new Date(day), "monthDay", {
    locale: navigator.language,
    timeZone: "UTC",
  });
}

/** A share of runs: rounded to a whole percent, a rare flake would read as 0%. */
export function formatRate(count: number, total: number): string {
  return (count / total).toLocaleString(undefined, {
    style: "percent",
    maximumSignificantDigits: 2,
  });
}
