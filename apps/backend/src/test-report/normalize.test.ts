import { describe, expect, it } from "vitest";

import { CtrfReportSchema, type CtrfTest } from "./ctrf";
import {
  getTestCaseKey,
  getTestOutcome,
  normalizeFilePath,
  normalizeTestReport,
} from "./normalize";

function createReport(input: {
  tests: CtrfTest[];
  files?: { filePath: string; variant?: string; duration: number }[];
  summary?: { start: number; stop: number };
}) {
  return CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: { name: "playwright", version: "1.66.0" },
      summary: input.summary ?? {
        start: 1_765_700_000_000,
        stop: 1_765_700_060_000,
      },
      tests: input.tests,
      ...(input.files ? { extra: { argos: { files: input.files } } } : {}),
    },
  });
}

describe("getTestOutcome", () => {
  it.each<[string, CtrfTest, ReturnType<typeof getTestOutcome>]>([
    ["passed", { name: "a", status: "passed", duration: 1 }, "passed"],
    ["failed", { name: "a", status: "failed", duration: 1 }, "failed"],
    ["skipped", { name: "a", status: "skipped", duration: 0 }, "skipped"],
    ["pending", { name: "a", status: "pending", duration: 0 }, "skipped"],
    ["other", { name: "a", status: "other", duration: 0 }, "skipped"],
    [
      "passed after a failed attempt",
      {
        name: "a",
        status: "passed",
        duration: 1,
        retries: 1,
        retryAttempts: [{ status: "failed", duration: 1 }],
      },
      "flaky",
    ],
    [
      "passed with only the flaky flag",
      { name: "a", status: "passed", duration: 1, flaky: true },
      "flaky",
    ],
    [
      "failed after retries",
      {
        name: "a",
        status: "failed",
        duration: 1,
        retries: 1,
        retryAttempts: [{ status: "failed", duration: 1 }],
      },
      "failed",
    ],
    [
      "expected to fail and failed",
      {
        name: "a",
        status: "failed",
        duration: 1,
        extra: { argos: { expectedStatus: "failed" } },
      },
      "passed",
    ],
    [
      "expected to fail and passed",
      {
        name: "a",
        status: "passed",
        duration: 1,
        extra: { argos: { expectedStatus: "failed" } },
      },
      "failed",
    ],
  ])("%s", (_label, test, outcome) => {
    expect(getTestOutcome(test)).toBe(outcome);
  });
});

describe("normalizeFilePath", () => {
  it.each([
    [undefined, ""],
    ["", ""],
    ["e2e/login.spec.ts", "e2e/login.spec.ts"],
    ["./e2e/login.spec.ts", "e2e/login.spec.ts"],
    ["e2e\\login.spec.ts", "e2e/login.spec.ts"],
    [".\\e2e\\login.spec.ts", "e2e/login.spec.ts"],
  ])("%s", (input, expected) => {
    expect(normalizeFilePath(input)).toBe(expected);
  });
});

describe("getTestCaseKey", () => {
  const base = { variant: "chromium", file: "a.spec.ts", titlePath: ["x"] };

  it("is stable", () => {
    expect(getTestCaseKey(base)).toBe(getTestCaseKey({ ...base }));
    expect(getTestCaseKey(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ["variant", { ...base, variant: "firefox" }],
    ["no variant", { ...base, variant: null }],
    ["file", { ...base, file: "b.spec.ts" }],
    ["title path", { ...base, titlePath: ["y"] }],
    ["title split", { ...base, titlePath: ["x", ""] }],
  ])("changes with the %s", (_label, input) => {
    expect(getTestCaseKey(input)).not.toBe(getTestCaseKey(base));
  });
});

describe("normalizeTestReport", () => {
  it("adds every attempt to the duration of a test", () => {
    const { executions } = normalizeTestReport(
      createReport({
        tests: [
          {
            name: "logs in",
            suite: ["Login"],
            filePath: "./e2e/login.spec.ts",
            status: "passed",
            duration: 300,
            retries: 2,
            retryAttempts: [
              { status: "failed", duration: 1000 },
              { status: "failed", duration: 900 },
            ],
            extra: { argos: { variant: "chromium" } },
          },
        ],
      }),
    );
    expect(executions[0]).toMatchObject({
      kind: "test",
      file: "e2e/login.spec.ts",
      titlePath: ["Login", "logs in"],
      variant: "chromium",
      outcome: "flaky",
      attempts: 3,
      durationMs: 2200,
      repeatIndex: 0,
    });
  });

  it("sums the tests of a file nobody measured", () => {
    const { executions } = normalizeTestReport(
      createReport({
        tests: [
          { name: "a", filePath: "a.test.ts", status: "passed", duration: 10 },
          { name: "b", filePath: "a.test.ts", status: "failed", duration: 20 },
          { name: "c", filePath: "b.test.ts", status: "skipped", duration: 0 },
          { name: "d", status: "passed", duration: 5 },
        ],
      }),
    );
    expect(
      executions
        .filter((execution) => execution.kind === "file")
        .map(({ file, outcome, durationMs }) => ({
          file,
          outcome,
          durationMs,
        })),
    ).toEqual([
      { file: "a.test.ts", outcome: "failed", durationMs: 30 },
      { file: "b.test.ts", outcome: "skipped", durationMs: 0 },
    ]);
  });

  it("takes the duration of a measured file, setup included", () => {
    const { executions } = normalizeTestReport(
      createReport({
        tests: [
          {
            name: "a",
            filePath: "a.test.ts",
            status: "passed",
            duration: 10,
            extra: { argos: { variant: "unit" } },
          },
        ],
        files: [
          { filePath: "a.test.ts", variant: "unit", duration: 40 },
          { filePath: "c.test.ts", duration: 7 },
        ],
      }),
    );
    expect(
      executions
        .filter((execution) => execution.kind === "file")
        .map(({ file, variant, outcome, durationMs }) => ({
          file,
          variant,
          outcome,
          durationMs,
        })),
    ).toEqual([
      { file: "a.test.ts", variant: "unit", outcome: "passed", durationMs: 40 },
      { file: "c.test.ts", variant: null, outcome: "skipped", durationMs: 7 },
    ]);
  });

  it("keeps two tests with the same name as two repeats", () => {
    const { executions } = normalizeTestReport(
      createReport({
        tests: [
          { name: "a", filePath: "a.test.ts", status: "passed", duration: 1 },
          { name: "a", filePath: "a.test.ts", status: "failed", duration: 2 },
          {
            name: "a",
            filePath: "a.test.ts",
            status: "passed",
            duration: 3,
            extra: { argos: { repeatIndex: 1 } },
          },
        ],
      }),
    );
    expect(
      executions.filter((execution) => execution.kind === "test"),
    ).toMatchObject([
      { outcome: "passed", durationMs: 1, repeatIndex: 0 },
      { outcome: "failed", durationMs: 2, repeatIndex: 1 },
      { outcome: "passed", durationMs: 3, repeatIndex: 2 },
    ]);
  });

  it("keeps each repeat of a test", () => {
    const { executions } = normalizeTestReport(
      createReport({
        tests: [0, 1].map((repeatIndex) => ({
          name: "a",
          filePath: "a.test.ts",
          status: "passed" as const,
          duration: 1,
          extra: { argos: { repeatIndex } },
        })),
      }),
    );
    expect(
      executions
        .filter((execution) => execution.kind === "test")
        .map((execution) => execution.repeatIndex),
    ).toEqual([0, 1]);
  });

  it("reads the timing of the run", () => {
    expect(normalizeTestReport(createReport({ tests: [] }))).toEqual({
      executions: [],
      startedAt: "2025-12-14T08:13:20.000Z",
      durationMs: 60_000,
      frameworkVersion: "1.66.0",
      // Not in the report: it is from a reporter older than balancing.
      balanced: false,
      plannedTestCount: null,
    });
  });

  it("leaves out a start in microseconds", () => {
    const summary = {
      start: 1_765_700_000_000_000,
      stop: 1_765_700_060_000_000,
    };
    expect(normalizeTestReport(createReport({ tests: [], summary }))).toEqual(
      expect.objectContaining({ startedAt: null, durationMs: null }),
    );
  });
});

describe("CtrfReportSchema", () => {
  it("refuses a version it does not know", () => {
    const result = CtrfReportSchema.safeParse({
      reportFormat: "CTRF",
      specVersion: "0.2.0",
      results: {
        tool: { name: "jest" },
        summary: { start: 0, stop: 0 },
        tests: [],
      },
    });
    expect(result.success).toBe(false);
  });
});
