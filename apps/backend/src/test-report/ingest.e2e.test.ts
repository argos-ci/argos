import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import { TestCase, type Project, type TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { CtrfReport, CtrfTest } from "./ctrf";
import {
  createCtrfReport,
  createIngestedTestRun,
  ingestShardReport,
} from "./testing";

async function ingestShard(
  testRun: TestRun,
  index: number,
  report: CtrfReport,
) {
  const shard = await factory.TestRunShard.create({
    testRunId: testRun.id,
    index,
  });
  await ingestShardReport(shard, report);
}

async function getDailyStats(project: Project) {
  return knex("test_case_daily_stats")
    .join("test_cases", "test_cases.id", "test_case_daily_stats.testCaseId")
    .where("test_cases.projectId", project.id)
    .select(
      "test_cases.kind",
      "test_cases.titlePath",
      "test_case_daily_stats.passed",
      "test_case_daily_stats.failed",
      "test_case_daily_stats.flaky",
      "test_case_daily_stats.skipped",
      "test_case_daily_stats.durationSumMs",
      "test_case_daily_stats.durationCount",
      "test_case_daily_stats.durationMaxMs",
    )
    .orderBy(["test_cases.kind", "test_cases.titlePath"]);
}

const loginTests: CtrfTest[] = [
  {
    name: "logs in",
    suite: ["Login"],
    filePath: "e2e/login.spec.ts",
    status: "passed",
    duration: 1200,
  },
  {
    name: "logs out",
    suite: ["Login"],
    filePath: "e2e/login.spec.ts",
    status: "passed",
    duration: 800,
    retries: 1,
    retryAttempts: [{ status: "failed", duration: 3000 }],
  },
];

const signupTests: CtrfTest[] = [
  {
    name: "signs up",
    filePath: "e2e/signup.spec.ts",
    status: "failed",
    duration: 500,
  },
  {
    name: "is skipped",
    filePath: "e2e/signup.spec.ts",
    status: "skipped",
    duration: 0,
  },
];

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      await use(await factory.Project.create());
    },
    { auto: true },
  ],
});

describe("ingestTestReport", () => {
  test("stores the tests, their executions and the day's stats", async ({
    project,
  }) => {
    const { testRun, shard } = await createIngestedTestRun({
      projectId: project.id,
      tests: loginTests,
    });

    await expect(
      TestCase.query()
        .where("projectId", project.id)
        .orderBy(["kind", "titlePath"])
        .select("kind", "file", "titlePath", "variant"),
    ).resolves.toMatchObject([
      { kind: "file", file: "e2e/login.spec.ts", titlePath: [], variant: null },
      { kind: "test", titlePath: ["Login", "logs in"] },
      { kind: "test", titlePath: ["Login", "logs out"] },
    ]);

    const executions = await knex("test_case_executions")
      .where("testRunShardId", shard.id)
      .select("outcome", "attempts", "durationMs")
      .orderBy("durationMs");
    expect(executions).toEqual([
      { outcome: "passed", attempts: 1, durationMs: 1200 },
      { outcome: "flaky", attempts: 2, durationMs: 3800 },
      { outcome: "flaky", attempts: 1, durationMs: 5000 },
    ]);

    // Only a test that passed on its first attempt tells how long it takes.
    await expect(getDailyStats(project)).resolves.toEqual([
      {
        kind: "file",
        titlePath: [],
        passed: 0,
        failed: 0,
        flaky: 1,
        skipped: 0,
        durationSumMs: "0",
        durationCount: 0,
        durationMaxMs: 0,
      },
      {
        kind: "test",
        titlePath: ["Login", "logs in"],
        passed: 1,
        failed: 0,
        flaky: 0,
        skipped: 0,
        durationSumMs: "1200",
        durationCount: 1,
        durationMaxMs: 1200,
      },
      {
        kind: "test",
        titlePath: ["Login", "logs out"],
        passed: 0,
        failed: 0,
        flaky: 1,
        skipped: 0,
        durationSumMs: "0",
        durationCount: 0,
        durationMaxMs: 0,
      },
    ]);

    await expect(shard.$query()).resolves.toMatchObject({
      ingestedAt: expect.any(Date),
      startedAt: new Date("2025-12-14T08:13:20.000Z"),
      durationMs: 10_000,
      frameworkVersion: "1.66.0",
      passedCount: 1,
      flakyCount: 1,
      failedCount: 0,
    });
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
    });
  });

  test("completes a run with its last shard", async ({ project }) => {
    const testRun = await factory.TestRun.create({
      projectId: project.id,
      externalId: "nonce",
      shardTotal: 2,
    });

    await ingestShard(testRun, 1, createCtrfReport(loginTests));
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "pending",
      balancing: null,
      durationMs: null,
    });

    await ingestShard(testRun, 2, createCtrfReport(signupTests));
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
      balancing: "off",
      durationMs: 10_000,
      duplicateTestCount: 0,
      unrunTestCount: null,
    });
  });

  test("estimates the time balancing saved a run", async ({ project }) => {
    const testRun = await factory.TestRun.create({
      projectId: project.id,
      framework: "playwright",
      externalId: "nonce",
      shardTotal: 2,
    });
    const createBalancedReport = (files: Record<string, number>) =>
      createCtrfReport(
        Object.entries(files).map(([filePath, duration]) => ({
          name: "works",
          filePath,
          status: "passed",
          duration,
        })),
        { balanced: true, plannedTests: Object.keys(files).length },
      );

    await ingestShard(
      testRun,
      1,
      createBalancedReport({ "e2e/a.spec.ts": 7000, "e2e/d.spec.ts": 1000 }),
    );
    await ingestShard(
      testRun,
      2,
      createBalancedReport({ "e2e/b.spec.ts": 5000, "e2e/c.spec.ts": 2000 }),
    );

    // Playwright gives a and b to the first shard: 4 seconds more of tests.
    await expect(testRun.$query()).resolves.toMatchObject({
      balancing: "on",
      durationMs: 10_000,
      unbalancedEstimateMs: 14_000,
      balancedEstimateMs: null,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });

  test("counts a report once when the job runs again", async ({ project }) => {
    const { shard } = await createIngestedTestRun({
      projectId: project.id,
      tests: loginTests,
    });
    await ingestShardReport(shard, createCtrfReport(loginTests));

    await expect(
      knex("test_case_executions").where("testRunShardId", shard.id).count(),
    ).resolves.toEqual([{ count: "3" }]);
    const stats = await getDailyStats(project);
    expect(stats.map((row) => row.passed + row.flaky)).toEqual([1, 1, 1]);
  });

  test("adds the runs of a test across reports", async ({ project }) => {
    for (const status of ["passed", "failed"] as const) {
      await createIngestedTestRun({
        projectId: project.id,
        tests: [{ name: "a", filePath: "a.test.ts", status, duration: 100 }],
      });
    }

    await expect(
      TestCase.query().where({ projectId: project.id, kind: "test" }),
    ).resolves.toHaveLength(1);
    const [, testStats] = await getDailyStats(project);
    expect(testStats).toMatchObject({
      passed: 1,
      failed: 1,
      durationSumMs: "100",
      durationCount: 1,
    });
  });
});
