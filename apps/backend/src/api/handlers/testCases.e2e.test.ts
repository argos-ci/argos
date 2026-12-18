import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import config from "@/config";
import type { Project, TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import type { CtrfTest } from "@/test-report/ctrf";
import { getStatsDay } from "@/test-report/partition";
import {
  createIngestedTestRun,
  failed,
  findIngestedTestCase,
  flaky,
  passed,
} from "@/test-report/testing";

import { createTestHandlerApp } from "../test-util";
import {
  getTestCaseHandler,
  listTestCaseRunsHandler,
  listTestCasesHandler,
  listTestCaseVariantsHandler,
} from "./testCases";

const app = createTestHandlerApp(
  listTestCasesHandler,
  listTestCaseVariantsHandler,
  getTestCaseHandler,
  listTestCaseRunsHandler,
);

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

/** Stats count by UTC day: runs at the start of today share one. */
const TODAY = getStatsDay(new Date());

/** Runs of the project, at the given minutes past midnight today. */
async function ingestRuns(
  project: Project,
  runs: { minute: number; tests: CtrfTest[]; values?: Partial<TestRun> }[],
) {
  for (const { minute, tests, values } of runs) {
    await createIngestedTestRun({
      projectId: project.id,
      createdAt: new Date(
        Date.parse(`${TODAY}T00:00:00.000Z`) + minute * 60_000,
      ).toISOString(),
      tests,
      values,
    });
  }
}

/** A request for a path of the project acme/web, as `token`. */
function get(path: string, token: string) {
  return request(app)
    .get(`/projects/acme/web${path}`)
    .set("Authorization", `Bearer ${token}`);
}

beforeAll(() => {
  z.globalRegistry.clear();
});

describe("listTestCases", () => {
  test("ranks the tests and reads their variants", async ({
    project,
    token,
  }) => {
    await ingestRuns(project, [
      {
        minute: 1,
        values: { name: "e2e" },
        tests: [
          passed("login", 300, "chromium"),
          flaky("checkout", "chromium"),
        ],
      },
      {
        minute: 2,
        values: { name: "nightly" },
        tests: [passed("login", 100, "chromium")],
      },
      {
        minute: 3,
        values: { name: "unit" },
        tests: [passed("parse", 10, "node"), failed("broken")],
      },
    ]);
    const login = await findIngestedTestCase(project, "login");
    const list = (query: string) =>
      get(`/test-cases?${query}`, token).expect(200);

    const slowest = await list("ranking=slowest-tests");
    expect(slowest.body.totalCount).toBe(2);
    expect(slowest.body.testCases).toHaveLength(2);
    // A test two suites run counts the runs of both.
    expect(slowest.body.testCases[0]).toEqual({
      id: login.id,
      file: "login.spec.ts",
      titlePath: ["login"],
      variant: "chromium",
      suites: ["e2e", "nightly"],
      url: `${config.get("server.url")}/acme/web/test-insights/${login.id}`,
      runCount: 2,
      failedCount: 0,
      failureRate: 0,
      flakyCount: 0,
      flakyRate: 0,
      meanDurationMs: 200,
      durationChange: null,
      lastFailedOn: null,
      lastFlakyOn: null,
    });

    const flakyTests = await list("ranking=flaky");
    expect(flakyTests.body.testCases).toMatchObject([
      {
        titlePath: ["checkout"],
        flakyCount: 1,
        flakyRate: 1,
        lastFlakyOn: TODAY,
      },
    ]);
    const failing = await list("ranking=failing");
    expect(failing.body.testCases).toMatchObject([
      { titlePath: ["broken"], failureRate: 1, lastFailedOn: TODAY },
    ]);
    const unit = await list("ranking=slowest-tests&suite=unit&variant=node");
    expect(unit.body.testCases).toMatchObject([{ titlePath: ["parse"] }]);

    const variants = await get("/test-case-variants", token).expect(200);
    expect(variants.body).toEqual({ variants: ["chromium", "node"] });
    const unitVariants = await get(
      "/test-case-variants?suite=unit",
      token,
    ).expect(200);
    expect(unitVariants.body).toEqual({ variants: ["node"] });
  });

  test("400s without a ranking", async ({ token }) => {
    await get("/test-cases", token).expect(400);
  });

  test("403s for a project API key without Read projects", async ({
    project,
  }) => {
    const { token } = await factory.createProjectToken({
      projects: [project],
      permissions: ["builds:write"],
    });
    await get("/test-cases?ranking=flaky", token).expect(403);
  });
});

describe("getTestCase", () => {
  test("reads a test and its last 90 days", async ({ project, token }) => {
    await ingestRuns(project, [
      { minute: 1, values: { name: "e2e" }, tests: [passed("login", 100)] },
      { minute: 2, values: { name: "e2e" }, tests: [passed("login", 300)] },
      { minute: 3, values: { name: "nightly" }, tests: [failed("login")] },
      { minute: 4, values: { name: "nightly" }, tests: [flaky("login")] },
    ]);
    const login = await findIngestedTestCase(project, "login");

    const res = await get(`/test-cases/${login.id}`, token).expect(200);

    expect(res.body).toMatchObject({
      id: login.id,
      suites: ["e2e", "nightly"],
      runCount: 4,
      passedCount: 2,
      failedCount: 1,
      failureRate: 0.25,
      flakyCount: 1,
      flakyRate: 0.25,
      meanDurationMs: 200,
    });
    expect(res.body.days).toHaveLength(90);
    expect(res.body.days[0]).toMatchObject({
      runCount: 0,
      meanDurationMs: null,
    });
    expect(res.body.days.at(-1)).toEqual({
      date: TODAY,
      runCount: 4,
      passedCount: 2,
      failedCount: 1,
      flakyCount: 1,
      meanDurationMs: 200,
    });
  });

  test("404s for a test of another project", async ({ project, token }) => {
    const other = await factory.Project.create({
      accountId: project.accountId,
    });
    await ingestRuns(other, [{ minute: 1, tests: [passed("login", 1)] }]);
    const login = await findIngestedTestCase(other, "login");

    for (const testCaseId of [login.id, "login", "99999999"]) {
      await get(`/test-cases/${testCaseId}`, token).expect(404);
      await get(`/test-cases/${testCaseId}/runs`, token).expect(404);
    }
  });
});

describe("listTestCaseRuns", () => {
  test("lists the runs of a test, the latest first", async ({
    project,
    token,
  }) => {
    await ingestRuns(project, [
      {
        minute: 1,
        values: {
          name: "e2e",
          branch: "main",
          ciProvider: "github-actions",
          runId: "123",
          runAttempt: 2,
        },
        tests: [passed("login", 100)],
      },
      { minute: 2, values: { name: "nightly" }, tests: [flaky("login")] },
      { minute: 3, values: { name: "e2e" }, tests: [passed("login", 300)] },
    ]);
    const login = await findIngestedTestCase(project, "login");
    const list = (query: string) =>
      get(`/test-cases/${login.id}/runs?${query}`, token).expect(200);

    const firstPage = await list("perPage=2");
    expect(firstPage.body.pageInfo).toEqual({ total: 3, page: 1, perPage: 2 });
    expect(firstPage.body.results).toMatchObject([
      { result: "passed", durationMs: 300, suite: "e2e" },
      { result: "flaky", durationMs: 200, attempts: 2, suite: "nightly" },
    ]);
    const secondPage = await list("perPage=2&page=2");
    expect(secondPage.body.results).toEqual([
      {
        createdAt: `${TODAY}T00:01:00.000Z`,
        result: "passed",
        attempts: 1,
        durationMs: 100,
        suite: "e2e",
        branch: "main",
        commit: expect.stringMatching(/^[0-9a-f]{40}$/),
        ciProvider: "github-actions",
        runId: "123",
        runAttempt: 2,
      },
    ]);

    const flakyRuns = await list("result=flaky");
    expect(flakyRuns.body.pageInfo.total).toBe(1);
    expect(flakyRuns.body.results).toMatchObject([{ result: "flaky" }]);
  });
});
