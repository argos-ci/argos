import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import {
  TestCase,
  TestRun,
  TestRunShard,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { CtrfReportSchema, type CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";
import { normalizeTestReport } from "./normalize";

const commit = "a".repeat(40);

function createReport(tests: CtrfTest[]) {
  return CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: { name: "playwright", version: "1.66.0" },
      summary: { start: 1_765_700_000_000, stop: 1_765_700_010_000 },
      tests,
    },
  });
}

async function createTestRun(project: Project, shardTotal: number) {
  return TestRun.query().insertAndFetch({
    projectId: project.id,
    name: "playwright",
    framework: "playwright",
    externalId: shardTotal > 1 ? "nonce" : null,
    shardTotal,
    commit,
    branch: "main",
    authSource: "project-token",
    status: "pending",
  });
}

async function createShard(testRun: TestRun, index: number) {
  return TestRunShard.query().insertAndFetch({
    testRunId: testRun.id,
    index,
    sha256: "b".repeat(64),
    sizeBytes: 100,
    specVersion: "0.3.0",
    jobStatus: "progress",
    finalizedAt: new Date().toISOString(),
  });
}

async function ingest(
  testRun: TestRun,
  shard: TestRunShard,
  tests: CtrfTest[],
) {
  await ingestTestReport({
    shard,
    testRun,
    ...normalizeTestReport(createReport(tests)),
  });
}

async function getDailyStats(project: Project) {
  return knex("test_case_daily_stats")
    .join("test_cases", "test_cases.id", "test_case_daily_stats.testCaseId")
    .where("test_cases.projectId", project.id)
    .select(
      "test_cases.kind",
      "test_cases.file",
      "test_cases.titlePath",
      "test_case_daily_stats.runs",
      "test_case_daily_stats.passed",
      "test_case_daily_stats.failed",
      "test_case_daily_stats.flaky",
      "test_case_daily_stats.skipped",
      "test_case_daily_stats.durationSumMs",
      "test_case_daily_stats.durationCount",
      "test_case_daily_stats.durationMaxMs",
    )
    .orderBy(["test_cases.kind", "test_cases.file", "test_cases.titlePath"]);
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
      const project = await factory.Project.create();
      await use(project);
    },
    { auto: true },
  ],
});

describe("ingestTestReport", () => {
  test("stores the tests, their executions and the day's stats", async ({
    project,
  }) => {
    const testRun = await createTestRun(project, 1);
    const shard = await createShard(testRun, 1);
    await ingest(testRun, shard, loginTests);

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
        file: "e2e/login.spec.ts",
        titlePath: [],
        runs: 1,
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
        file: "e2e/login.spec.ts",
        titlePath: ["Login", "logs in"],
        runs: 1,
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
        file: "e2e/login.spec.ts",
        titlePath: ["Login", "logs out"],
        runs: 1,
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
      testsCount: 2,
      passedCount: 1,
      flakyCount: 1,
    });
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
      testsCount: 2,
      passedCount: 1,
      flakyCount: 1,
      failedCount: 0,
    });
  });

  test("completes a run with its last shard", async ({ project }) => {
    const testRun = await createTestRun(project, 2);
    const [first, second] = await Promise.all([
      createShard(testRun, 1),
      createShard(testRun, 2),
    ]);

    await ingest(testRun, first, loginTests);
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "pending",
      testsCount: 2,
    });

    await ingest(testRun, second, signupTests);
    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
      testsCount: 4,
      passedCount: 1,
      flakyCount: 1,
      failedCount: 1,
      skippedCount: 1,
    });
  });

  test("counts a report once when the job runs again", async ({ project }) => {
    const testRun = await createTestRun(project, 1);
    const shard = await createShard(testRun, 1);
    await ingest(testRun, shard, loginTests);
    await ingest(testRun, shard, loginTests);

    await expect(
      knex("test_case_executions").where("testRunShardId", shard.id).count(),
    ).resolves.toEqual([{ count: "3" }]);
    const stats = await getDailyStats(project);
    expect(stats.map((row) => row.runs)).toEqual([1, 1, 1]);
    await expect(testRun.$query()).resolves.toMatchObject({ testsCount: 2 });
  });

  test("adds the runs of a test across reports", async ({ project }) => {
    for (const status of ["passed", "failed"] as const) {
      const testRun = await createTestRun(project, 1);
      const shard = await createShard(testRun, 1);
      await ingest(testRun, shard, [
        { name: "a", filePath: "a.test.ts", status, duration: 100 },
      ]);
    }

    await expect(
      TestCase.query().where({ projectId: project.id, kind: "test" }),
    ).resolves.toHaveLength(1);
    const [, testStats] = await getDailyStats(project);
    expect(testStats).toMatchObject({
      runs: 2,
      passed: 1,
      failed: 1,
      durationSumMs: "100",
      durationCount: 1,
    });
  });
});
