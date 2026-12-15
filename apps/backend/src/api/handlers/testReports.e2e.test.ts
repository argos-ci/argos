import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { afterEach, test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import config from "@/config";
import { knex } from "@/database";
import { TestRun, TestRunShard, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";
import { uploadFileWithPostUrl } from "@/storage/testing";
import { testReportJob } from "@/test-report/job";
import { getTestCaseKey } from "@/test-report/normalize";
import { createIngestedTestRun } from "@/test-report/testing";
import { setupRedis } from "@/util/redis/testing";

import { createTestHandlerApp } from "../test-util";
import {
  createTestReportHandler,
  finalizeTestReportHandler,
  getTestDurationsHandler,
} from "./testReports";

const app = createTestHandlerApp(
  createTestReportHandler,
  finalizeTestReportHandler,
  getTestDurationsHandler,
);

setupRedis();

const commit = "a".repeat(40);

/**
 * A gzipped CTRF report no earlier run has uploaded: the bucket outlives the
 * database.
 */
function createReportFile() {
  const report = {
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    reportId: crypto.randomUUID(),
    results: {
      tool: { name: "vitest", version: "5.1.2" },
      summary: { start: Date.now() - 1000, stop: Date.now() },
      tests: [
        {
          name: "adds",
          suite: ["math"],
          filePath: "src/math.test.ts",
          status: "passed",
          duration: 12,
        },
      ],
    },
  };
  const bytes = gzipSync(JSON.stringify(report));
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function createBody(overrides: Record<string, unknown> = {}) {
  return {
    framework: "vitest",
    commit,
    branch: "main",
    report: {
      format: "ctrf",
      specVersion: "0.3.0",
      sha256: "b".repeat(64),
      size: 100,
    },
    ...overrides,
  };
}

function createReport(body: Record<string, unknown>, token = "the-token") {
  return request(app)
    .post("/test-reports")
    .set("Authorization", `Bearer ${token}`)
    .send(body);
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      const project = await factory.Project.create();
      await factory.createProjectToken({
        projects: [project],
        token: "the-token",
      });
      await use(project);
    },
    { auto: true },
  ],
});

describe("createTestReport", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  afterEach(() => {
    config.set("testReports.enabled", true);
  });

  test("creates a run waiting for its report", async ({ project }) => {
    const res = await createReport(createBody()).expect(201);

    expect(res.body).toMatchObject({
      accepted: true,
      testReport: { status: "uploading" },
      upload: {
        postUrl: expect.stringContaining(config.get("testReports.bucketName")),
        fields: { "Content-Type": "application/gzip" },
      },
    });
    await expect(
      TestRun.query().findById(res.body.testReport.testRunId),
    ).resolves.toMatchObject({
      projectId: project.id,
      name: "vitest",
      framework: "vitest",
      externalId: null,
      shardTotal: 1,
      commit,
      branch: "main",
      authSource: "project-token",
      status: "pending",
    });
  });

  test("adds the shards sharing a nonce to one run", async () => {
    const shard = (index: number) =>
      createBody({ parallel: { nonce: "run-1", index, total: 2 } });

    const first = await createReport(shard(1)).expect(201);
    const second = await createReport(shard(2)).expect(201);
    expect(second.body.testReport.testRunId).toBe(
      first.body.testReport.testRunId,
    );

    // A retry whose first response was lost: the shard is still waiting.
    const retried = await createReport(shard(2)).expect(201);
    expect(retried.body.testReport.id).toBe(second.body.testReport.id);

    await TestRunShard.query()
      .findById(second.body.testReport.id)
      .patch({ finalizedAt: new Date().toISOString() });
    const again = await createReport(shard(2)).expect(409);
    expect(again.body.error).toBe(
      'Shard 2 of the test run "vitest" already has a report. Send a parallel nonce unique to each CI run attempt.',
    );
    await expect(TestRunShard.query().resultSize()).resolves.toBe(2);
  });

  test("refuses a shard disagreeing with its run", async () => {
    await createReport(
      createBody({ parallel: { nonce: "run-1", index: 1, total: 2 } }),
    ).expect(201);

    await createReport(
      createBody({ parallel: { nonce: "run-1", index: 2, total: 3 } }),
    ).expect(409);
    await createReport(
      createBody({
        commit: "c".repeat(40),
        parallel: { nonce: "run-1", index: 2, total: 2 },
      }),
    ).expect(409);
  });

  test("keeps the runs of two suites apart", async () => {
    const parallel = { nonce: "run-1", index: 1, total: 1 };
    const unit = await createReport(
      createBody({ name: "unit", parallel }),
    ).expect(201);
    const browser = await createReport(
      createBody({ name: "browser", parallel }),
    ).expect(201);
    expect(browser.body.testReport.testRunId).not.toBe(
      unit.body.testReport.testRunId,
    );
  });

  test("refuses a CTRF version Argos doesn't read", async () => {
    await createReport(
      createBody({
        report: {
          format: "ctrf",
          specVersion: "0.2.0",
          sha256: "b".repeat(64),
          size: 100,
        },
      }),
    ).expect(400);
  });

  test("creates nothing when reports are off", async () => {
    config.set("testReports.enabled", false);
    const res = await createReport(createBody()).expect(200);
    expect(res.body).toEqual({ accepted: false });
    await expect(TestRun.query().resultSize()).resolves.toBe(0);
  });
});

describe("finalizeTestReport", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  test("refuses a report that isn't uploaded", async () => {
    const created = await createReport(createBody()).expect(201);
    const res = await request(app)
      .post(`/test-reports/${created.body.testReport.id}/finalize`)
      .set("Authorization", "Bearer the-token")
      .expect(400);
    expect(res.body.error).toBe(
      "The test report is not uploaded. Upload it with the `upload` that creating it returned, then finalize it.",
    );
  });

  test("hides the reports of other projects", async () => {
    const created = await createReport(createBody()).expect(201);
    const other = await factory.Project.create();
    await factory.createProjectToken({
      projects: [other],
      token: "other-token",
    });
    await request(app)
      .post(`/test-reports/${created.body.testReport.id}/finalize`)
      .set("Authorization", "Bearer other-token")
      .expect(404);
  });

  test("reads an uploaded report", async ({ project }) => {
    const file = createReportFile();
    const created = await createReport(
      createBody({
        report: {
          format: "ctrf",
          specVersion: "0.3.0",
          sha256: file.sha256,
          size: file.bytes.length,
        },
      }),
    ).expect(201);
    await uploadFileWithPostUrl(
      created.body.upload,
      file.bytes,
      "application/gzip",
    );

    const finalized = await request(app)
      .post(`/test-reports/${created.body.testReport.id}/finalize`)
      .set("Authorization", "Bearer the-token")
      .expect(202);
    expect(finalized.body.testReport.status).toBe("processing");

    await testReportJob.run(created.body.testReport.id, { logger });

    await expect(
      knex("test_cases")
        .where("projectId", project.id)
        .orderBy("kind")
        .select("kind", "file", "titlePath"),
    ).resolves.toEqual([
      { kind: "file", file: "src/math.test.ts", titlePath: [] },
      { kind: "test", file: "src/math.test.ts", titlePath: ["math", "adds"] },
    ]);
    await expect(
      TestRun.query().findById(created.body.testReport.testRunId),
    ).resolves.toMatchObject({ status: "complete" });
    await expect(
      TestRunShard.query().findById(created.body.testReport.id),
    ).resolves.toMatchObject({ passedCount: 1 });
  });
});

describe("getTestDurations", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  afterEach(() => {
    config.set("testReports.durationsEnabled", true);
  });

  const file = "src/math.test.ts";
  const fileKey = getTestCaseKey({ variant: null, file, titlePath: [] });
  const testKey = getTestCaseKey({
    variant: null,
    file,
    titlePath: ["math", "adds"],
  });

  function getDurations(body: Record<string, unknown>) {
    return request(app)
      .post("/test-runs/durations")
      .set("Authorization", "Bearer the-token")
      .send({
        framework: "vitest",
        commit,
        branch: "main",
        parallel: { nonce: "run-1", total: 2 },
        ...body,
      });
  }

  /** A run of the test, `daysAgo` days before now. */
  function ingestRun(
    project: Project,
    input: { daysAgo: number; duration: number; flaky?: boolean },
  ) {
    return createIngestedTestRun({
      projectId: project.id,
      createdAt: new Date(
        Date.now() - input.daysAgo * 86_400_000,
      ).toISOString(),
      tests: [
        {
          name: "adds",
          suite: ["math"],
          filePath: file,
          status: "passed",
          duration: input.duration,
          ...(input.flaky ? { flaky: true } : {}),
        },
      ],
    });
  }

  test("serves the mean of the 14 full days before the run", async ({
    project,
  }) => {
    for (const run of [
      { daysAgo: 1, duration: 100 },
      { daysAgo: 14, duration: 300 },
      // A retry's time says nothing about the next run.
      { daysAgo: 2, duration: 5_000, flaky: true },
      // Today can still change, and 15 days ago is out.
      { daysAgo: 0, duration: 5_000 },
      { daysAgo: 15, duration: 5_000 },
    ]) {
      await ingestRun(project, run);
    }

    const files = await getDurations({}).expect(200);
    expect(files.headers["content-encoding"]).toBe("gzip");
    expect(files.body).toEqual({ durations: { [fileKey]: 200 } });

    const tests = await getDurations({ kind: "test" }).expect(200);
    expect(tests.body).toEqual({ durations: { [testKey]: 200 } });
  });

  test("reads the days before the first shard planned the run", async ({
    project,
  }) => {
    await factory.TestRun.create({
      projectId: project.id,
      externalId: "run-1",
      shardTotal: 2,
      commit,
      plannedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    });
    await ingestRun(project, { daysAgo: 12, duration: 100 });
    // Landed after the run was planned.
    await ingestRun(project, { daysAgo: 5, duration: 5_000 });

    const res = await getDurations({}).expect(200);
    expect(res.body).toEqual({ durations: { [fileKey]: 100 } });
    await expect(
      TestRun.query().where("projectId", project.id).resultSize(),
    ).resolves.toBe(3);
  });

  test("plans the run its shards report to", async ({ project }) => {
    await getDurations({}).expect(200);
    const [testRun] = await TestRun.query().where("projectId", project.id);
    invariant(testRun, "Asking for durations created no run");
    expect(testRun.plannedAt).toEqual(expect.any(Date));

    const report = await createReport(
      createBody({ parallel: { nonce: "run-1", index: 1, total: 2 } }),
    ).expect(201);
    expect(report.body.testReport.testRunId).toBe(testRun.id);
  });

  test("plans a run a shard reported to first", async ({ project }) => {
    const report = await createReport(
      createBody({ parallel: { nonce: "run-1", index: 1, total: 2 } }),
    ).expect(201);
    await getDurations({}).expect(200, { durations: {} });

    const testRuns = await TestRun.query().where("projectId", project.id);
    expect(testRuns).toEqual([
      expect.objectContaining({
        id: report.body.testReport.testRunId,
        plannedAt: expect.any(Date),
      }),
    ]);
  });

  test("serves no durations when they are off", async () => {
    config.set("testReports.durationsEnabled", false);
    await getDurations({}).expect(200, { durations: null });
    await expect(TestRun.query().resultSize()).resolves.toBe(0);
  });
});
