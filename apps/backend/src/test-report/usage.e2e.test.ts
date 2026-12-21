import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import type { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";
import {
  createCtrfReport,
  createIngestedTestRun,
  flaky,
  passed,
} from "./testing";
import { countUncountedTestResults } from "./usage";

const tests: CtrfTest[] = [
  passed("a", 1000),
  // Retried: one test result of 200 ms.
  flaky("b"),
  { ...passed("c", 300), status: "failed" },
  { ...passed("d", 400), extra: { argos: { repeatIndex: 0 } } },
  { ...passed("d", 500), extra: { argos: { repeatIndex: 1 } } },
  { ...passed("e", 600), status: "skipped" },
];

function getUsage(project: Project) {
  return knex("test_result_daily_usage")
    .where("projectId", project.id)
    .select(
      knex.raw("date::text"),
      "framework",
      "testResultCount",
      "testDurationMs",
    )
    .orderBy(["date", "framework"]);
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      await use(await factory.Project.create());
    },
    { auto: true },
  ],
});

describe("test result usage", () => {
  test("counts each test that ran, once per repeat with its retries", async ({
    project,
  }) => {
    const { shard } = await createIngestedTestRun({
      projectId: project.id,
      tests,
      createdAt: "2026-12-20T10:00:00.000Z",
    });
    await createIngestedTestRun({
      projectId: project.id,
      tests: [passed("a", 1000)],
      createdAt: "2026-12-20T23:00:00.000Z",
    });
    await createIngestedTestRun({
      projectId: project.id,
      tests: [passed("a", 1000)],
      createdAt: "2026-12-21T00:00:00.000Z",
      values: { framework: "playwright" },
    });
    // A job retried after the ingest committed.
    await ingestTestReport(
      await shard.$fetchGraph("testRun"),
      createCtrfReport(tests),
    );

    await expect(shard.$query()).resolves.toMatchObject({
      testDurationMs: 2400,
    });
    await expect(getUsage(project)).resolves.toEqual([
      {
        date: "2026-12-20",
        framework: "vitest",
        testResultCount: 6,
        testDurationMs: "3400",
      },
      {
        date: "2026-12-21",
        framework: "playwright",
        testResultCount: 1,
        testDurationMs: "1000",
      },
    ]);
  });

  test("counts the shards an older ingest stored", async ({ project }) => {
    for (const createdAt of [
      "2026-12-15T10:00:00.000Z",
      "2026-12-15T11:00:00.000Z",
      "2026-12-16T10:00:00.000Z",
    ]) {
      await createIngestedTestRun({ projectId: project.id, tests, createdAt });
    }
    // Not ingested yet: its ingest will count it.
    await factory.TestRunShard.create({
      testRunId: (await factory.TestRun.create({ projectId: project.id })).id,
    });
    const counted = await getUsage(project);
    await knex("test_run_shards").update({ testDurationMs: null });
    await knex("test_result_daily_usage").delete();

    await expect(countUncountedTestResults()).resolves.toBe(3);
    await expect(getUsage(project)).resolves.toEqual(counted);
    await expect(countUncountedTestResults()).resolves.toBe(0);
  });
});
