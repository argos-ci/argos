import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import { knex } from "@/database";
import { TestRun, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { purgeExpiredTestReports } from "./retention";
import { createIngestedTestRun } from "./testing";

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
    const test = (name: string) => ({
      name,
      filePath: `${name}.test.ts`,
      status: "passed" as const,
      duration: 1,
    });
    // Runs are kept from September 1st on, daily stats from November 2025 on.
    // A test that last ran before goes with them.
    const [, , kept] = await Promise.all(
      [
        {
          createdAt: "2025-10-20T00:00:00.000Z",
          tests: [test("a"), test("b")],
        },
        { createdAt: "2026-08-31T23:00:00.000Z", tests: [test("a")] },
        { createdAt: "2026-09-01T00:00:00.000Z", tests: [test("a")] },
      ].map((run) => createIngestedTestRun({ projectId: project.id, ...run })),
    );
    invariant(kept, "The third run was not created");

    await purgeExpiredTestReports(now);

    await expect(
      TestRun.query().where("projectId", project.id).select("id"),
    ).resolves.toEqual([{ id: kept.testRun.id }]);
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
    expect(executionPartitions).toContain("test_case_executions_y2026m09");
    expect(executionPartitions).not.toContain("test_case_executions_y2026m08");
    expect(executionPartitions).not.toContain("test_case_executions_y2025m10");

    const statsPartitions = await getPartitions("test_case_daily_stats");
    expect(statsPartitions).toContain("test_case_daily_stats_y2026m08");
    expect(statsPartitions).not.toContain("test_case_daily_stats_y2025m10");

    await expect(
      knex("test_cases").orderBy(["kind", "file"]).pluck("file"),
    ).resolves.toEqual(["a.test.ts", "a.test.ts"]);
  });
});
