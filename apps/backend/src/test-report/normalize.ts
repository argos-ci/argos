import { createHash } from "node:crypto";

import type { TestCaseKind } from "@/database/models";
import { PG_INTEGER_MAX } from "@/database/util/biginteger";

import type { ArgosFile, CtrfReport, CtrfTest } from "./ctrf";

export const TEST_CASE_OUTCOMES = [
  "passed",
  "failed",
  "flaky",
  "skipped",
] as const;

export type TestCaseOutcome = (typeof TEST_CASE_OUTCOMES)[number];

/**
 * What one test, or one file, did in a report. `test_case_executions` stores
 * it, but for its start.
 */
export type TestCaseExecutionInput = {
  key: string;
  kind: TestCaseKind;
  file: string;
  titlePath: string[];
  variant: string | null;
  repeatIndex: number;
  outcome: TestCaseOutcome;
  attempts: number;
  durationMs: number;
  /**
   * When its first attempt started, in epoch milliseconds. Null for a file, and
   * when the report doesn't say.
   */
  startMs: number | null;
};

/** The largest value a `smallint` column holds. */
const MAX_SMALLINT = 32_767;

/**
 * Identify a test across runs by where it is and what it is called, not by the
 * runner's id: Vitest numbers tests by position, so its ids change when a test
 * is added above, and Jest has none. A rename makes a new test.
 */
export function getTestCaseKey(input: {
  variant: string | null;
  file: string;
  titlePath: string[];
}): string {
  return createHash("sha256")
    .update(JSON.stringify([input.variant, input.file, input.titlePath]))
    .digest("hex");
}

/**
 * Relative to the repository root with `/` separators, as Argos reporters
 * write it. Other reporters may write `./` or Windows separators.
 */
export function normalizeFilePath(filePath: string | undefined): string {
  if (!filePath) {
    return "";
  }
  return filePath.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
}

function clampInt(value: number, max: number): number {
  return Math.min(Math.round(value), max);
}

/** A duration its column holds. */
export function clampDurationMs(value: number): number {
  return clampInt(value, PG_INTEGER_MAX);
}

/**
 * The outcome of a test. A test runs again only after an unexpected result, so
 * an expected final result with earlier attempts is flaky. CTRF's `other` is
 * what a runner reports for an interrupted or unknown result: it says nothing
 * about the test, so it counts as skipped.
 */
export function getTestOutcome(test: CtrfTest): TestCaseOutcome {
  if (test.status !== "passed" && test.status !== "failed") {
    return "skipped";
  }
  const expectedStatus =
    test.extra?.argos?.expectedStatus === "failed" ? "failed" : "passed";
  if (test.status !== expectedStatus) {
    return "failed";
  }
  const retried =
    test.flaky === true ||
    (test.retryAttempts?.length ?? 0) > 0 ||
    (test.retries ?? 0) > 0;
  return retried ? "flaky" : "passed";
}

/**
 * A start past year 9999 is in another unit, from a reporter writing
 * microseconds: no timestamp column takes it.
 */
const MAX_START_MS = Date.UTC(10_000, 0, 1);

/** A start in epoch milliseconds, null when it can't be one. */
function getStartMs(start: number | undefined): number | null {
  return start && start > 0 && start < MAX_START_MS ? start : null;
}

function getTestExecution(test: CtrfTest): TestCaseExecutionInput {
  const file = normalizeFilePath(test.filePath);
  const titlePath = [...(test.suite ?? []), test.name];
  const variant = test.extra?.argos?.variant ?? null;
  const earlierAttempts = test.retryAttempts ?? [];
  // CTRF's `duration` is the final attempt: the earlier ones add theirs.
  const durationMs = earlierAttempts.reduce(
    (total, attempt) => total + (attempt.duration ?? 0),
    test.duration,
  );
  return {
    key: getTestCaseKey({ variant, file, titlePath }),
    kind: "test",
    file,
    titlePath,
    variant,
    repeatIndex: test.extra?.argos?.repeatIndex ?? 0,
    outcome: getTestOutcome(test),
    attempts: clampInt(
      Math.max(earlierAttempts.length, test.retries ?? 0) + 1,
      MAX_SMALLINT,
    ),
    durationMs: clampDurationMs(durationMs),
    startMs: getStartMs((earlierAttempts[0] ?? test).start),
  };
}

/**
 * The outcome of a file from the outcomes of its tests: failed if one failed,
 * flaky if one was, skipped if all were.
 */
export function getFileOutcome(outcomes: TestCaseOutcome[]): TestCaseOutcome {
  if (outcomes.includes("failed")) {
    return "failed";
  }
  if (outcomes.includes("flaky")) {
    return "flaky";
  }
  if (outcomes.includes("passed")) {
    return "passed";
  }
  return "skipped";
}

/**
 * One execution per file. Argos reporters measure a file, setup included, in
 * `extra.argos.files`; other reporters only give tests, so a file is the sum
 * of its tests there.
 */
function getFileExecutions(
  tests: TestCaseExecutionInput[],
  files: ArgosFile[],
): TestCaseExecutionInput[] {
  const byFile = new Map<
    string,
    {
      file: string;
      variant: string | null;
      outcomes: TestCaseOutcome[];
      testsDurationMs: number;
      measuredDurationMs: number | null;
    }
  >();
  const getEntry = (file: string, variant: string | null) => {
    const id = JSON.stringify([variant, file]);
    let entry = byFile.get(id);
    if (!entry) {
      entry = {
        file,
        variant,
        outcomes: [],
        testsDurationMs: 0,
        measuredDurationMs: null,
      };
      byFile.set(id, entry);
    }
    return entry;
  };
  for (const test of tests) {
    if (!test.file) {
      continue;
    }
    const entry = getEntry(test.file, test.variant);
    entry.outcomes.push(test.outcome);
    entry.testsDurationMs += test.durationMs;
  }
  for (const measured of files) {
    const file = normalizeFilePath(measured.filePath);
    if (!file) {
      continue;
    }
    const entry = getEntry(file, measured.variant ?? null);
    entry.measuredDurationMs =
      (entry.measuredDurationMs ?? 0) +
      measured.duration +
      (measured.setupDuration ?? 0);
  }
  return Array.from(byFile.values(), (entry) => ({
    key: getTestCaseKey({
      variant: entry.variant,
      file: entry.file,
      titlePath: [],
    }),
    kind: "file",
    file: entry.file,
    titlePath: [],
    variant: entry.variant,
    repeatIndex: 0,
    outcome: getFileOutcome(entry.outcomes),
    attempts: 1,
    durationMs: clampDurationMs(
      entry.measuredDurationMs ?? entry.testsDurationMs,
    ),
    startMs: null,
  }));
}

/**
 * The tests of a report, each listing a run of its own. A test listed again
 * with the same name and repeat gets the next repeat: Vitest allows two tests
 * of one name, and a reporter that doesn't name the variant lists a test once
 * per Playwright project.
 */
function getTestExecutions(tests: CtrfTest[]): TestCaseExecutionInput[] {
  const repeats = new Map<string, { used: Set<number>; last: number }>();
  const executions: TestCaseExecutionInput[] = [];
  for (const test of tests) {
    const execution = getTestExecution(test);
    let entry = repeats.get(execution.key);
    if (!entry) {
      entry = { used: new Set(), last: -1 };
      repeats.set(execution.key, entry);
    }
    const repeatIndex = entry.used.has(execution.repeatIndex)
      ? entry.last + 1
      : execution.repeatIndex;
    if (repeatIndex > MAX_SMALLINT) {
      continue;
    }
    entry.used.add(repeatIndex);
    entry.last = Math.max(entry.last, repeatIndex);
    executions.push({ ...execution, repeatIndex });
  }
  return executions;
}

/**
 * The executions a report holds, tests then files, the timing of the run and
 * how the shard was planned.
 */
export function normalizeTestReport(report: CtrfReport): {
  executions: TestCaseExecutionInput[];
  startedAt: string | null;
  durationMs: number | null;
  frameworkVersion: string | null;
  balanced: boolean;
  plannedTestCount: number | null;
} {
  const argos = report.results.extra?.argos;
  const tests = getTestExecutions(report.results.tests);
  const files = getFileExecutions(tests, argos?.files ?? []);
  const { start, stop } = report.results.summary;
  const startMs = getStartMs(start);
  return {
    executions: [...tests, ...files],
    startedAt: startMs === null ? null : new Date(startMs).toISOString(),
    durationMs:
      startMs !== null && stop >= startMs
        ? clampDurationMs(stop - startMs)
        : null,
    frameworkVersion: report.results.tool.version ?? null,
    balanced: argos?.balanced ?? false,
    plannedTestCount:
      argos?.plannedTests === undefined
        ? null
        : clampInt(argos.plannedTests, PG_INTEGER_MAX),
  };
}
