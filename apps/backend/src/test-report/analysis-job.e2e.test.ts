import { afterEach, beforeEach, describe, expect, test } from "vitest";

import config from "@/config";
import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";
import { setupRedis } from "@/util/redis/testing";

import { testRunAnalysisJob } from "./analysis-job";
import {
  createCtrfReport,
  createIngestedTestRun,
  createReportedShard,
  passed,
} from "./testing";

setupRedis();

const STARTED_AT = Date.UTC(2026, 11, 14);

describe("testRunAnalysisJob", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  afterEach(() => {
    config.set("testReports.billingStartDate", "");
  });

  test("stores the coverage of a run, the time balancing saved and its billing verdict", async () => {
    config.set("testReports.billingStartDate", "2026-12-14T00:00:00Z");
    const project = await factory.Project.create();
    await createIngestedTestRun({
      projectId: project.id,
      tests: [
        passed("a", 4000),
        passed("b", 4000),
        passed("c", 4500),
        passed("d", 8000),
        passed("e", 500),
      ],
    });
    const testRun = await factory.TestRun.create({
      projectId: project.id,
      framework: "playwright",
      externalId: "nonce",
      shardTotal: 2,
    });
    // Each shard has two workers, and starts its longest file first.
    const shards = [
      [
        { ...passed("a", 4000), start: STARTED_AT },
        { ...passed("b", 4000), start: STARTED_AT + 4000 },
        { ...passed("d", 8000), start: STARTED_AT },
      ],
      // On a machine half as fast: both take twice as long as in the other run.
      [
        { ...passed("c", 9000), start: STARTED_AT },
        { ...passed("e", 1000), start: STARTED_AT },
      ],
    ];
    for (const [index, tests] of shards.entries()) {
      await createReportedShard({
        testRun,
        index: index + 1,
        report: createCtrfReport(tests, {
          balanced: true,
          plannedTests: tests.length,
        }),
      });
    }

    await testRunAnalysisJob.run(testRun.id, { logger });

    await expect(testRun.$query()).resolves.toMatchObject({
      balancing: "on",
      durationMs: 10_000,
      // Playwright gives d to the second shard, whose machine takes 16 seconds
      // to run it, after the one it spends on the rest.
      balancingSavingMs: 7000,
      shardSplits: [
        { balancedMs: 16_000, unbalancedMs: 12_500 },
        { balancedMs: 5000, unbalancedMs: 8500 },
      ],
      duplicateTestCount: 0,
      unrunTestCount: 0,
      billingVerdict: "first_runs",
    });
  });
});
