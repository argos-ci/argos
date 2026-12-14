import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import { TestRun, TestRunShard, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { CtrfReportSchema } from "./ctrf";
import { ingestTestReport } from "./ingest";
import { normalizeTestReport } from "./normalize";
import { purgeExpiredTestReports } from "./retention";

/** A run of one test, ingested as if it was uploaded at `date`. */
async function createIngestedRun(project: Project, date: string) {
  const testRun = await TestRun.query().insertAndFetch({
    createdAt: date,
    projectId: project.id,
    name: "vitest",
    framework: "vitest",
    shardTotal: 1,
    commit: "a".repeat(40),
    branch: "main",
    authSource: "project-token",
    status: "pending",
  });
  const shard = await TestRunShard.query().insertAndFetch({
    createdAt: date,
    testRunId: testRun.id,
    index: 1,
    sha256: "b".repeat(64),
    sizeBytes: 100,
    specVersion: "0.3.0",
    jobStatus: "progress",
  });
  const report = CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: { name: "vitest" },
      summary: { start: 0, stop: 0 },
      tests: [
        { name: "a", filePath: "a.test.ts", status: "passed", duration: 1 },
      ],
    },
  });
  await ingestTestReport({ shard, testRun, ...normalizeTestReport(report) });
  return testRun;
}

async function getPartitions(table: string): Promise<string[]> {
  const result = await knex.raw<{ rows: { name: string }[] }>(
    `SELECT child.relname AS name
    FROM pg_inherits
    JOIN pg_class parent ON parent.oid = pg_inherits.inhparent
    JOIN pg_class child ON child.oid = pg_inherits.inhrelid
    WHERE parent.relname = ?`,
    [table],
  );
  return result.rows.map((row) => row.name);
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

describe("purgeExpiredTestReports", () => {
  test("drops the months past retention and keeps the others", async ({
    project,
  }) => {
    const now = new Date("2026-12-14T12:00:00.000Z");
    // Runs are kept from September 1st on, daily stats from November 2025 on.
    const [, , kept] = await Promise.all([
      createIngestedRun(project, "2025-10-20T00:00:00.000Z"),
      createIngestedRun(project, "2026-08-31T23:00:00.000Z"),
      createIngestedRun(project, "2026-09-01T00:00:00.000Z"),
    ]);

    await purgeExpiredTestReports(now);

    await expect(
      TestRun.query().where("projectId", project.id).select("id"),
    ).resolves.toEqual([{ id: kept.id }]);
    // A run stores its test and its file.
    await expect(knex("test_case_executions").count()).resolves.toEqual([
      { count: "2" },
    ]);
    await expect(
      knex("test_case_daily_stats").orderBy("date").pluck("date"),
    ).resolves.toEqual([
      new Date("2026-08-31T00:00:00.000Z"),
      new Date("2026-08-31T00:00:00.000Z"),
      new Date("2026-09-01T00:00:00.000Z"),
      new Date("2026-09-01T00:00:00.000Z"),
    ]);

    const executionPartitions = await getPartitions("test_case_executions");
    expect(executionPartitions).toEqual(
      expect.arrayContaining([
        "test_case_executions_y2026m09",
        "test_case_executions_y2027m01",
      ]),
    );
    expect(executionPartitions).not.toContain("test_case_executions_y2026m08");
    expect(executionPartitions).not.toContain("test_case_executions_y2025m10");

    const statsPartitions = await getPartitions("test_case_daily_stats");
    expect(statsPartitions).toEqual(
      expect.arrayContaining([
        "test_case_daily_stats_y2026m08",
        "test_case_daily_stats_y2027m01",
      ]),
    );
    expect(statsPartitions).not.toContain("test_case_daily_stats_y2025m10");
  });
});
