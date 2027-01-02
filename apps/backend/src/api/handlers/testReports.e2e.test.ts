import request from "supertest";
import {
  afterEach,
  test as base,
  beforeAll,
  describe,
  expect,
  vi,
} from "vitest";
import z from "zod";

import config from "@/config";
import { knex } from "@/database";
import {
  TestRun,
  TestRunShard,
  type Account,
  type Project,
  type Subscription,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";
import { uploadFileWithPostUrl } from "@/storage/testing";
import { stripe, type Stripe } from "@/stripe";
import {
  ENDED_TRIAL_STRIPE_SUBSCRIPTION,
  TRIAL_STRIPE_PRODUCT_ID,
  TRIAL_STRIPE_SUBSCRIPTION_ID,
  TRIALING_STRIPE_SUBSCRIPTION,
} from "@/stripe/fixtures/trial-subscription";
import { testRunAnalysisJob } from "@/test-report/analysis-job";
import { testReportJob } from "@/test-report/job";
import { getTestCaseKey } from "@/test-report/normalize";
import {
  countTestMinutes,
  createIngestedTestRun,
  createReportFile,
} from "@/test-report/testing";
import { getRedisClient } from "@/util/redis/client";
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
function createNewReportFile() {
  return createReportFile({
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
  });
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
    const file = createNewReportFile();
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

    const push = vi.spyOn(testRunAnalysisJob, "push").mockResolvedValue();
    await testReportJob.run(created.body.testReport.id, { logger });

    expect(push).toHaveBeenCalledWith(created.body.testReport.testRunId);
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

  function getDurations(body: Record<string, unknown>, token = "the-token") {
    return request(app)
      .post("/test-runs/durations")
      .set("Authorization", `Bearer ${token}`)
      .send({
        framework: "vitest",
        commit,
        branch: "main",
        parallel: { nonce: "run-1", total: 2 },
        ...body,
      });
  }

  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();

  function ingestRun(
    project: Project,
    input: { daysAgo: number; duration: number; flaky?: boolean },
  ) {
    return createIngestedTestRun({
      projectId: project.id,
      createdAt: daysAgo(input.daysAgo),
      tests: [
        {
          name: "adds",
          suite: ["math"],
          filePath: file,
          status: "passed",
          duration: input.duration,
          flaky: input.flaky,
        },
      ],
    });
  }

  test("serves the mean of the last 14 days, today included", async ({
    project,
  }) => {
    for (const run of [
      { daysAgo: 0, duration: 100 },
      { daysAgo: 14, duration: 300 },
      // A retry's time says nothing about the next run.
      { daysAgo: 2, duration: 5_000, flaky: true },
      { daysAgo: 15, duration: 5_000 },
    ]) {
      await ingestRun(project, run);
    }

    const files = await getDurations({}).expect(200);
    expect(files.body).toEqual({ durations: { [fileKey]: 200 } });

    const tests = await getDurations({ kind: "test" }).expect(200);
    expect(tests.body).toEqual({ durations: { [testKey]: 200 } });
  });

  test("keeps the durations of a commit when a report lands", async ({
    project,
  }) => {
    const redis = await getRedisClient();
    const expectDurations = async (
      body: Record<string, unknown>,
      durations: Record<string, number>,
    ) => {
      // The cache expires between the shards of a long run.
      await redis.flushDb();
      await getDurations(body).expect(200, { durations });
    };

    await expectDurations({}, {});
    await ingestRun(project, { daysAgo: 0, duration: 100 });
    // Another shard, then a job run again, which sends a new nonce.
    await expectDurations({}, {});
    await expectDurations({ parallel: { nonce: "run-2", total: 2 } }, {});
    await expectDurations(
      { commit: "b".repeat(40), parallel: { nonce: "run-3", total: 2 } },
      { [fileKey]: 100 },
    );
  });

  describe("on an account with a limit", () => {
    const INCLUDED_TEST_MINUTES = 5000;

    /** A token reaches the projects its own account has. */
    async function moveProject(project: Project, account: Account) {
      await project.$query().patch({ accountId: account.id });
      await factory.createProjectToken({
        projects: [project],
        token: "moved-token",
      });
    }

    /** Move the project to a personal account, on Hobby. */
    async function moveToHobby(project: Project) {
      await factory.Plan.create({
        name: "free",
        includedTestMinutes: INCLUDED_TEST_MINUTES,
      });
      await moveProject(project, await factory.UserAccount.create());
    }

    /**
     * Move the project to a team that reached its spend limit, if it is charged
     * for its test minutes.
     */
    async function moveToTeam(
      project: Project,
      input: {
        additionalTestMinutePrice: number | null;
        blockWhenSpendLimitIsReached?: boolean;
        subscription?: Partial<Subscription>;
      },
    ) {
      const [plan, subscriber, account] = await Promise.all([
        factory.Plan.create({ usageBased: true }),
        factory.User.create(),
        factory.TeamAccount.create({
          meteredSpendLimitByPeriod: 10,
          blockWhenSpendLimitIsReached:
            input.blockWhenSpendLimitIsReached ?? true,
        }),
      ]);
      await factory.Subscription.create({
        accountId: account.id,
        planId: plan.id,
        currency: "usd",
        additionalScreenshotPrice: 0.003,
        includedTestMinutes: 100,
        additionalTestMinutePrice: input.additionalTestMinutePrice,
        provider: "stripe",
        stripeSubscriptionId: "sub_test_minutes",
        subscriberId: subscriber.id,
        ...input.subscription,
      });
      await moveProject(project, account);
      await countTestMinutes({ projectId: project.id, minutes: 1000 });
    }

    /** What a shard gets once the cache expired, minutes later in a long run. */
    async function getAnswer(body: Record<string, unknown>) {
      const redis = await getRedisClient();
      await redis.flushDb();
      const res = await getDurations(body, "moved-token").expect(200);
      return res.body;
    }

    const rerun = { parallel: { nonce: "run-2", total: 2 } };
    const nextCommit = {
      commit: "b".repeat(40),
      parallel: { nonce: "run-3", total: 2 },
    };

    test("balances every shard of a run that reaches the limit, run again included", async ({
      project,
    }) => {
      await moveToHobby(project);
      await countTestMinutes({
        projectId: project.id,
        minutes: INCLUDED_TEST_MINUTES - 1,
      });
      await ingestRun(project, { daysAgo: 0, duration: 100 });
      const balanced = { durations: { [fileKey]: 100 } };

      await expect(getAnswer({})).resolves.toEqual(balanced);
      await countTestMinutes({ projectId: project.id, minutes: 1 });
      await expect(getAnswer({})).resolves.toEqual(balanced);
      await expect(getAnswer(rerun)).resolves.toEqual(balanced);
      await expect(getAnswer(nextCommit)).resolves.toEqual({
        durations: null,
        message: expect.stringContaining("test minutes its plan includes"),
      });
    });

    test("balances again from the first commit of the next period, and no run of a limited one", async ({
      project,
    }) => {
      await moveToHobby(project);
      await countTestMinutes({
        projectId: project.id,
        minutes: INCLUDED_TEST_MINUTES,
      });
      await ingestRun(project, { daysAgo: 0, duration: 100 });
      const limited = { durations: null, message: expect.any(String) };
      await expect(getAnswer({})).resolves.toEqual(limited);

      // A month later, what was used belongs to the period before.
      await knex("billable_test_run_usage").update({
        ranAt: knex.raw(`"ranAt" - interval '1 month'`),
      });
      await expect(getAnswer(rerun)).resolves.toEqual(limited);
      await expect(getAnswer(nextCommit)).resolves.toEqual({
        durations: { [fileKey]: 100 },
      });
    });

    test("stops balancing a team that reached the spend limit pausing its builds", async ({
      project,
    }) => {
      await moveToTeam(project, { additionalTestMinutePrice: 0.015 });
      await expect(getAnswer({})).resolves.toEqual({
        durations: null,
        message: expect.stringContaining("spend limit"),
      });
    });

    test("keeps balancing a team whose spend limit only sends emails", async ({
      project,
    }) => {
      await moveToTeam(project, {
        additionalTestMinutePrice: 0.015,
        blockWhenSpendLimitIsReached: false,
      });
      await expect(getAnswer({})).resolves.toEqual({ durations: {} });
    });

    test("stops balancing a trial that used its included minutes, without a payment method", async ({
      project,
    }) => {
      await moveToTeam(project, {
        additionalTestMinutePrice: 0.0015,
        subscription: { status: "trialing", paymentMethodFilled: false },
      });
      await expect(getAnswer({})).resolves.toEqual({
        durations: null,
        message: expect.stringContaining("test minutes its plan includes"),
      });
    });

    test("ends a trial that used its included minutes, with a payment method", async ({
      project,
    }) => {
      await factory.Plan.create({ stripeProductId: TRIAL_STRIPE_PRODUCT_ID });
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        TRIALING_STRIPE_SUBSCRIPTION as Stripe.Response<Stripe.Subscription>,
      );
      const update = vi
        .spyOn(stripe.subscriptions, "update")
        .mockResolvedValue(
          ENDED_TRIAL_STRIPE_SUBSCRIPTION as Stripe.Response<Stripe.Subscription>,
        );
      await moveToTeam(project, {
        additionalTestMinutePrice: 0.0015,
        subscription: {
          status: "trialing",
          paymentMethodFilled: true,
          stripeSubscriptionId: TRIAL_STRIPE_SUBSCRIPTION_ID,
        },
      });
      await expect(getAnswer({})).resolves.toEqual({ durations: {} });
      expect(update).toHaveBeenCalledExactlyOnceWith(
        TRIAL_STRIPE_SUBSCRIPTION_ID,
        { trial_end: "now" },
      );
    });

    test("never limits a team that isn't charged for test minutes", async ({
      project,
    }) => {
      await moveToTeam(project, { additionalTestMinutePrice: null });
      await expect(getAnswer({})).resolves.toEqual({ durations: {} });
    });
  });

  test("creates the run its shards report to", async ({ project }) => {
    await getDurations({}).expect(200, { durations: {} });
    const testRun = await TestRun.query()
      .findOne({ projectId: project.id })
      .throwIfNotFound();

    const report = await createReport(
      createBody({ parallel: { nonce: "run-1", index: 1, total: 2 } }),
    ).expect(201);
    expect(report.body.testReport.testRunId).toBe(testRun.id);
  });

  test("serves no durations when they are off", async () => {
    config.set("testReports.durationsEnabled", false);
    await getDurations({}).expect(200, { durations: null });
    await expect(TestRun.query().resultSize()).resolves.toBe(0);
  });
});
