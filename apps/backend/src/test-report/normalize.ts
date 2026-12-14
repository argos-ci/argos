import { createHash } from "node:crypto";

import type { TestCaseKind } from "@/database/models";

import type { ArgosFile, CtrfReport, CtrfTest } from "./ctrf";

export type TestCaseOutcome = "passed" | "failed" | "flaky" | "skipped";

/**
 * What one test, or one file, did in a report: a row of
 * `test_case_executions`, before its test case has an id.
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
};

/** The largest value an `integer` column holds. */
const MAX_INT = 2_147_483_647;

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
    durationMs: clampInt(durationMs, MAX_INT),
  };
}

/**
 * The outcome of a file from the outcomes of its tests: failed if one failed,
 * flaky if one was, skipped if all were.
 */
function getFileOutcome(outcomes: TestCaseOutcome[]): TestCaseOutcome {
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
    durationMs: clampInt(
      entry.measuredDurationMs ?? entry.testsDurationMs,
      MAX_INT,
    ),
  }));
}

/**
 * The executions a report holds, tests then files, and the timing of the run.
 * A test listed twice under the same name (Vitest allows it) is one test:
 * the first listing counts.
 */
export function normalizeTestReport(report: CtrfReport): {
  executions: TestCaseExecutionInput[];
  startedAt: string | null;
  durationMs: number | null;
  frameworkVersion: string | null;
} {
  const seen = new Set<string>();
  const tests: TestCaseExecutionInput[] = [];
  for (const test of report.results.tests) {
    const execution = getTestExecution(test);
    const id = `${execution.key}:${execution.repeatIndex}`;
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    tests.push(execution);
  }
  const files = getFileExecutions(
    tests,
    report.results.extra?.argos?.files ?? [],
  );
  const { start, stop } = report.results.summary;
  return {
    executions: [...tests, ...files],
    startedAt: start > 0 ? new Date(start).toISOString() : null,
    durationMs:
      start > 0 && stop >= start ? clampInt(stop - start, MAX_INT) : null,
    frameworkVersion: report.results.tool.version ?? null,
  };
}
