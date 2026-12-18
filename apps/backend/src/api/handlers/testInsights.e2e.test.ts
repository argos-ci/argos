import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import type { Project, TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { getTestInsightsHandler, listTestRunsHandler } from "./testInsights";

const app = createTestHandlerApp(getTestInsightsHandler, listTestRunsHandler);

const MINUTE = 60_000;

const test = base.extend<{ project: Project; token: string }>({
  project: async ({}, use) => {
    await setupDatabase();
    const account = await factory.TeamAccount.create({ slug: "acme" });
    await use(
      await factory.Project.create({ accountId: account.id, name: "web" }),
    );
  },
  token: async ({ project }, use) => {
    const { token } = await factory.createProjectToken({
      projects: [project],
      permissions: ["projects:read"],
    });
    await use(token);
  },
});

/** An analyzed run of two shards: the slowest one, and one of `fastestShardMs`. */
async function createRun(
  values: Partial<TestRun> & {
    projectId: string;
    durationMs: number;
    fastestShardMs: number;
  },
) {
  const { fastestShardMs, ...runValues } = values;
  const testRun = await factory.TestRun.create({
    createdAt: new Date().toISOString(),
    status: "complete",
    shardTotal: 2,
    balancing: "off",
    balancingSavingMs: 0,
    duplicateTestCount: 0,
    unrunTestCount: 0,
    ...runValues,
  });
  await factory.TestRunShard.createMany(2, [
    { testRunId: testRun.id, index: 1, durationMs: values.durationMs },
    { testRunId: testRun.id, index: 2, durationMs: fastestShardMs },
  ]);
  return testRun;
}

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * MINUTE).toISOString();
}

beforeAll(() => {
  z.globalRegistry.clear();
});

describe("getTestInsights", () => {
  test("reads the figures of each suite", async ({ project, token }) => {
    await createRun({
      projectId: project.id,
      name: "e2e",
      framework: "playwright",
      balancing: "on",
      durationMs: 4 * MINUTE,
      fastestShardMs: 3 * MINUTE,
      balancingSavingMs: 2 * MINUTE,
    });
    await createRun({
      projectId: project.id,
      name: "unit",
      durationMs: 10 * MINUTE,
      fastestShardMs: 2 * MINUTE,
      balancingSavingMs: 3 * MINUTE,
    });

    const res = await request(app)
      .get("/projects/acme/web/test-insights?suite=e2e")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.suites).toHaveLength(1);
    const [suite] = res.body.suites;
    expect(suite).toMatchObject({
      name: "e2e",
      framework: "playwright",
      runCount: 1,
      medianDurationMs: 4 * MINUTE,
      balanced: true,
      balancedSince: expect.any(String),
      balancedRuns: {
        count: 1,
        durationMs: 4 * MINUTE,
        durationWithoutBalancingMs: 6 * MINUTE,
      },
      runsBeforeBalancing: null,
      savedThisMonthMs: 2 * MINUTE,
      potentialSavingMs: 0,
    });
    expect(suite.days).toHaveLength(30);
    expect(suite.days.at(-1)).toMatchObject({
      date: expect.any(String),
      runCount: 1,
      durationMs: 4 * MINUTE,
    });

    const all = await request(app)
      .get("/projects/acme/web/test-insights")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(all.body.suites).toHaveLength(2);
    expect(
      all.body.suites.find((suite: { name: string }) => suite.name === "unit"),
    ).toMatchObject({
      balanced: false,
      balancedRuns: null,
      potentialSavingMs: 3 * MINUTE,
      potentialSavingRunCount: 1,
    });
  });

  test("400s on an unknown time zone", async ({ token }) => {
    const res = await request(app)
      .get("/projects/acme/web/test-insights?timeZone=UTC%2B2")
      .set("Authorization", `Bearer ${token}`)
      .expect(400);
    expect(res.body.error).toMatch(/Unknown time zone/);
  });

  test("403s for a project API key without Read projects", async ({
    project,
  }) => {
    const { token } = await factory.createProjectToken({
      projects: [project],
      permissions: ["builds:write"],
    });
    await request(app)
      .get("/projects/acme/web/test-insights")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  test("401s for the API key of another project", async ({ project }) => {
    const other = await factory.Project.create({
      accountId: project.accountId,
      name: "other",
    });
    const { token } = await factory.createProjectToken({
      projects: [other],
      permissions: ["projects:read"],
    });
    await request(app)
      .get("/projects/acme/web/test-insights")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);
  });
});

describe("listTestRuns", () => {
  test("lists every run, newest first", async ({ project, token }) => {
    const balanced = await createRun({
      projectId: project.id,
      createdAt: minutesAgo(30),
      balancing: "on",
      durationMs: 4 * MINUTE,
      fastestShardMs: 3 * MINUTE,
      balancingSavingMs: 2 * MINUTE,
      prNumber: 12,
      ciProvider: "github-actions",
      runId: "123",
      runAttempt: 2,
    });
    // Left out of the medians, not of the list.
    const mixed = await createRun({
      projectId: project.id,
      createdAt: minutesAgo(20),
      balancing: "mixed",
      durationMs: 9 * MINUTE,
      fastestShardMs: MINUTE,
      balancingSavingMs: null,
      duplicateTestCount: 3,
    });
    const pending = await factory.TestRun.create({
      projectId: project.id,
      createdAt: minutesAgo(10),
      shardTotal: 2,
    });
    await factory.TestRunShard.create({ testRunId: pending.id, durationMs: 1 });

    const res = await request(app)
      .get("/projects/acme/web/test-runs")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.pageInfo).toEqual({ total: 3, page: 1, perPage: 30 });
    expect(res.body.results.map((run: { id: string }) => run.id)).toEqual([
      pending.id,
      mixed.id,
      balanced.id,
    ]);
    expect(res.body.results[0]).toMatchObject({
      shardCount: 2,
      durationMs: null,
      fastestShardMs: null,
      balancing: null,
    });
    expect(res.body.results[1]).toMatchObject({
      balancing: "mixed",
      durationMs: 9 * MINUTE,
      fastestShardMs: MINUTE,
      balancingSavingMs: null,
      duplicateTestCount: 3,
    });
    expect(res.body.results[2]).toEqual({
      id: balanced.id,
      createdAt: new Date(balanced.createdAt).toISOString(),
      suite: "vitest",
      framework: "vitest",
      commit: balanced.commit,
      branch: "main",
      prNumber: 12,
      ciProvider: "github-actions",
      runId: "123",
      runAttempt: 2,
      shardCount: 2,
      durationMs: 4 * MINUTE,
      fastestShardMs: 3 * MINUTE,
      balancing: "on",
      balancingSavingMs: 2 * MINUTE,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });

  test("filters by suite and branch, and paginates", async ({
    project,
    token,
  }) => {
    const run = { projectId: project.id, durationMs: MINUTE };
    const first = await createRun({
      ...run,
      createdAt: minutesAgo(3),
      fastestShardMs: 1,
    });
    const second = await createRun({
      ...run,
      createdAt: minutesAgo(2),
      fastestShardMs: 2,
    });
    await createRun({ ...run, name: "e2e", fastestShardMs: 3 });
    await createRun({ ...run, branch: "fix", fastestShardMs: 4 });

    const res = await request(app)
      .get("/projects/acme/web/test-runs?suite=vitest&branch=main&perPage=1")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(res.body.pageInfo).toEqual({ total: 2, page: 1, perPage: 1 });
    expect(res.body.results.map((run: { id: string }) => run.id)).toEqual([
      second.id,
    ]);

    const next = await request(app)
      .get(
        "/projects/acme/web/test-runs?suite=vitest&branch=main&perPage=1&page=2",
      )
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(next.body.results.map((run: { id: string }) => run.id)).toEqual([
      first.id,
    ]);
  });
});
