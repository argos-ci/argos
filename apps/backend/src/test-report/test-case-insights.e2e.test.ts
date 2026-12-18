import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import { TestCase, type Project, type TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { CtrfTest } from "./ctrf";
import {
  getTestCaseDays,
  getTestCaseExecutions,
  getTestCaseRankings,
  getTestCaseVariants,
} from "./test-case-insights";
import { createIngestedTestRun } from "./testing";

const NOW = new Date("2026-12-17T12:00:00.000Z");

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      await use(await factory.Project.create());
    },
    { auto: true },
  ],
});

function passed(name: string, duration: number, variant?: string): CtrfTest {
  return {
    name,
    filePath: `${name}.spec.ts`,
    status: "passed",
    duration,
    ...(variant ? { extra: { argos: { variant } } } : {}),
  };
}

function failed(name: string): CtrfTest {
  return { ...passed(name, 100), status: "failed" };
}

function flaky(name: string): CtrfTest {
  return {
    ...passed(name, 100),
    retries: 1,
    retryAttempts: [{ status: "failed", duration: 100 }],
  };
}

/** Runs of the project, each at noon of its day. */
async function ingestRuns(
  project: Project,
  runs: { day: string; tests: CtrfTest[]; values?: Partial<TestRun> }[],
) {
  for (const { day, tests, values } of runs) {
    await createIngestedTestRun({
      projectId: project.id,
      createdAt: `${day}T12:00:00.000Z`,
      tests,
      values,
    });
  }
}

async function getRankings(
  project: Project,
  filters: { suite?: string; variant?: string } = {},
) {
  const rankings = await getTestCaseRankings({
    projectId: project.id,
    suite: filters.suite ?? null,
    variant: filters.variant ?? null,
    now: NOW,
  });
  const getNames = (name: keyof typeof rankings) =>
    rankings[name].items.map(
      ({ testCase }) => testCase.titlePath.at(-1) ?? testCase.file,
    );
  return { ...rankings, getNames };
}

async function getTestCase(project: Project, name: string) {
  const testCase = await TestCase.query().findOne({
    projectId: project.id,
    kind: "test",
    file: `${name}.spec.ts`,
  });
  invariant(testCase, "The test was not ingested");
  return testCase;
}

describe("getTestCaseRankings", () => {
  test("ranks the tests and files of the last 30 days by duration", async ({
    project,
  }) => {
    const other = await factory.Project.create();
    await ingestRuns(other, [
      { day: "2026-12-17", tests: [passed("other", 90_000)] },
    ]);
    await ingestRuns(project, [
      // The last day before the 30, and their first one.
      { day: "2026-11-17", tests: [passed("old", 80_000)] },
      { day: "2026-11-18", tests: [passed("slow", 2000)] },
      { day: "2026-12-10", tests: [passed("slow", 2000)] },
      // The first of the last 7 days.
      { day: "2026-12-11", tests: [passed("slow", 3000), passed("fast", 10)] },
      // Neither a failure nor a retry tells how long a test takes.
      { day: "2026-12-17", tests: [failed("broken"), flaky("slow")] },
    ]);

    const { slowestTests, slowestFiles, getNames } = await getRankings(project);
    expect(getNames("slowestTests")).toEqual(["slow", "fast"]);
    expect(slowestTests.totalCount).toBe(2);
    expect(slowestTests.items[0]).toMatchObject({
      runCount: 4,
      meanDurationMs: 2333,
      durationChange: 0.5,
    });
    expect(slowestTests.items[1]).toMatchObject({
      meanDurationMs: 10,
      durationChange: null,
    });
    expect(getNames("slowestFiles")).toEqual(["slow.spec.ts", "fast.spec.ts"]);
    expect(slowestFiles.items[0]?.meanDurationMs).toBe(2333);
  });

  test("ranks flaky and failing tests by how often they were", async ({
    project,
  }) => {
    await ingestRuns(project, [
      { day: "2026-12-14", tests: [flaky("a"), failed("b"), flaky("c")] },
      { day: "2026-12-15", tests: [flaky("a"), failed("b"), passed("c", 1)] },
      { day: "2026-12-16", tests: [failed("a"), passed("b", 1)] },
      {
        day: "2026-12-17",
        tests: [
          passed("a", 1),
          { ...passed("b", 1), status: "skipped" },
          { ...passed("d", 1), status: "skipped" },
        ],
      },
    ]);

    const { flakyTests, failingTests, getNames } = await getRankings(project);
    expect(getNames("flakyTests")).toEqual(["a", "c"]);
    expect(flakyTests.items[0]).toMatchObject({
      runCount: 4,
      flakyCount: 2,
      failedCount: 1,
      lastFlakyOn: new Date("2026-12-15T00:00:00.000Z"),
    });
    expect(getNames("failingTests")).toEqual(["b", "a"]);
    expect(failingTests.items[0]).toMatchObject({
      runCount: 3,
      failedCount: 2,
      lastFailedOn: new Date("2026-12-15T00:00:00.000Z"),
    });
    // A test only skipped didn't run.
    expect(getNames("slowestTests")).not.toContain("d");
  });

  test("keeps the tests of a suite and of a variant", async ({ project }) => {
    const day = "2026-12-16";
    await ingestRuns(project, [
      {
        day,
        values: { name: "e2e" },
        tests: [
          passed("login", 300, "chromium"),
          passed("login", 200, "firefox"),
          passed("shared", 100, "chromium"),
        ],
      },
      { day, values: { name: "unit" }, tests: [passed("parse", 1, "node")] },
      {
        day,
        values: { name: "nightly" },
        tests: [passed("shared", 100, "chromium")],
      },
      {
        day: "2026-11-01",
        values: { name: "e2e" },
        tests: [passed("old", 1, "webkit")],
      },
    ]);
    const getVariants = (suite: string | null) =>
      getTestCaseVariants({ projectId: project.id, suite, now: NOW });

    const all = await getRankings(project);
    expect(all.slowestTests.totalCount).toBe(4);
    const e2e = await getRankings(project, { suite: "e2e" });
    expect(e2e.getNames("slowestTests")).toEqual(["login", "login", "shared"]);
    // A test that two suites run is in both.
    const nightly = await getRankings(project, { suite: "nightly" });
    expect(nightly.getNames("slowestTests")).toEqual(["shared"]);
    const chromium = await getRankings(project, {
      suite: "e2e",
      variant: "chromium",
    });
    expect(chromium.getNames("slowestTests")).toEqual(["login", "shared"]);

    await expect(getVariants(null)).resolves.toEqual([
      "chromium",
      "firefox",
      "node",
    ]);
    await expect(getVariants("unit")).resolves.toEqual(["node"]);
  });
});

describe("the history of a test", () => {
  test("has its results and duration on each day", async ({ project }) => {
    await ingestRuns(project, [
      { day: "2026-09-18", tests: [passed("login", 1)] },
      { day: "2026-09-19", tests: [passed("login", 100)] },
      { day: "2026-12-17", tests: [passed("login", 100)] },
      { day: "2026-12-17", tests: [passed("login", 300)] },
      { day: "2026-12-17", tests: [failed("login")] },
    ]);
    const testCase = await getTestCase(project, "login");
    const days = await getTestCaseDays(testCase.id, NOW);
    expect(days).toHaveLength(90);
    expect(days[0]).toEqual({
      date: new Date("2026-09-19T00:00:00.000Z"),
      runCount: 1,
      passedCount: 1,
      failedCount: 0,
      flakyCount: 0,
      meanDurationMs: 100,
    });
    expect(days[1]).toMatchObject({ runCount: 0, meanDurationMs: null });
    expect(days.at(-1)).toMatchObject({
      date: new Date("2026-12-17T00:00:00.000Z"),
      runCount: 3,
      passedCount: 2,
      failedCount: 1,
      meanDurationMs: 200,
    });
  });

  test("lists its runs, the latest first", async ({ project }) => {
    await ingestRuns(project, [
      { day: "2026-09-18", tests: [passed("login", 1)] },
      { day: "2026-12-15", tests: [passed("login", 100), passed("other", 1)] },
      { day: "2026-12-16", tests: [flaky("login")], values: { name: "e2e" } },
      { day: "2026-12-17", tests: [passed("login", 300)] },
    ]);
    const testCase = await getTestCase(project, "login");
    const getExecutions = (
      input: Partial<Parameters<typeof getTestCaseExecutions>[0]> = {},
    ) =>
      getTestCaseExecutions({
        testCaseId: testCase.id,
        outcome: null,
        after: 0,
        first: 2,
        now: NOW,
        ...input,
      });

    const firstPage = await getExecutions();
    expect(firstPage.total).toBe(3);
    expect(firstPage.results).toMatchObject([
      { outcome: "passed", durationMs: 300, attempts: 1 },
      { outcome: "flaky", durationMs: 200, attempts: 2, suite: "e2e" },
    ]);
    const secondPage = await getExecutions({ after: 2 });
    expect(secondPage.results).toMatchObject([{ durationMs: 100 }]);
    await expect(getExecutions({ outcome: "flaky" })).resolves.toMatchObject({
      total: 1,
      results: [{ outcome: "flaky" }],
    });
  });
});
