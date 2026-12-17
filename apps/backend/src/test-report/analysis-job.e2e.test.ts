import { beforeEach, describe, expect, test } from "vitest";

import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";
import { setupRedis } from "@/util/redis/testing";

import { testRunAnalysisJob } from "./analysis-job";
import { createCtrfReport, createReportedShard } from "./testing";

setupRedis();

const STARTED_AT = Date.UTC(2026, 11, 14);

describe("testRunAnalysisJob", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  test("stores the coverage of a run and the time balancing saved", async () => {
    const testRun = await factory.TestRun.create({
      framework: "playwright",
      externalId: "nonce",
      shardTotal: 2,
    });
    // Each shard has two workers, and starts its longest file first.
    const shards = [
      {
        "e2e/a.spec.ts": { after: 0, duration: 4000 },
        "e2e/b.spec.ts": { after: 4000, duration: 4000 },
        "e2e/d.spec.ts": { after: 0, duration: 8000 },
      },
      {
        "e2e/c.spec.ts": { after: 0, duration: 9000 },
        "e2e/e.spec.ts": { after: 0, duration: 1000 },
      },
    ];
    for (const [index, files] of shards.entries()) {
      await createReportedShard({
        testRun,
        index: index + 1,
        report: createCtrfReport(
          Object.entries(files).map(([filePath, times]) => ({
            name: "works",
            filePath,
            status: "passed",
            duration: times.duration,
            start: STARTED_AT + times.after,
          })),
          { balanced: true, plannedTests: Object.keys(files).length },
        ),
      });
    }

    await testRunAnalysisJob.run(testRun.id, { logger });

    await expect(testRun.$query()).resolves.toMatchObject({
      balancing: "on",
      durationMs: 10_000,
      // Playwright gives a, b and c to the first shard, whose workers start c
      // last: 13 seconds of tests, after the 2 it spends on the rest.
      balancingSavingMs: 5000,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });
});
