import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import { TestCase, type Project, type TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";
import { createCtrfReport, createIngestedTestRun } from "./testing";

async function ingestShard(testRun: TestRun, index: number, tests: CtrfTest[]) {
  const shard = await factory.TestRunShard.create({
    testRunId: testRun.id,
    index,
  });
  await ingestTestReport(
    await shard.$fetchGraph("testRun"),
    createCtrfReport(tests),
  );
  return shard;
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

    await ingestShard(testRun, 1, loginTests);
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "pending",
    });

    await ingestShard(testRun, 2, signupTests);
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
    });
  });

  test("counts a file once per run when shards split its tests", async ({
    project,
  }) => {
    const testRun = await factory.TestRun.create({
      projectId: project.id,
      externalId: "nonce",
      shardTotal: 5,
    });
    const getPart = (index: number): CtrfTest[] => [
      {
        name: `test ${index}`,
        filePath: "a.spec.ts",
        status: index === 5 ? "failed" : "passed",
        duration: index * 1000,
      },
    ];
    const getFileExecutions = () =>
      knex("test_case_executions as executions")
        .join("test_cases", "test_cases.id", "executions.testCaseId")
        .where({ projectId: project.id, kind: "file" })
        .select("outcome", "attempts", "durationMs");

    // At once, as the shards of a run report.
    await Promise.all(
      [1, 2, 3, 4].map((index) => ingestShard(testRun, index, getPart(index))),
    );

    await expect(getFileExecutions()).resolves.toEqual([
      { outcome: "passed", attempts: 1, durationMs: 10_000 },
    ]);
    const [fileStats, ...testStats] = await getDailyStats(project);
    expect(fileStats).toMatchObject({
      kind: "file",
      passed: 1,
      durationSumMs: "10000",
      durationCount: 1,
    });
    expect(testStats.map((row) => row.passed)).toEqual([1, 1, 1, 1]);

    await ingestShard(testRun, 5, getPart(5));

    await expect(getFileExecutions()).resolves.toEqual([
      { outcome: "failed", attempts: 1, durationMs: 15_000 },
    ]);
    const [failedFileStats] = await getDailyStats(project);
    expect(failedFileStats).toMatchObject({
      kind: "file",
      passed: 0,
      failed: 1,
      durationSumMs: "0",
      durationCount: 0,
    });
  });

  test("counts a report once when the job runs again", async ({ project }) => {
    const { shard } = await createIngestedTestRun({
      projectId: project.id,
      tests: loginTests,
    });
    await ingestTestReport(
      await shard.$fetchGraph("testRun"),
      createCtrfReport(loginTests),
    );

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
