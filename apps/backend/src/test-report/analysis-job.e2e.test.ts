import { beforeEach, describe, expect, test } from "vitest";

import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";
import { setupRedis } from "@/util/redis/testing";

import { testRunAnalysisJob } from "./analysis-job";
import { ingestTestReport } from "./ingest";
import { createCtrfReport } from "./testing";

setupRedis();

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
    const shards = [
      { "e2e/a.spec.ts": 7000, "e2e/d.spec.ts": 1000 },
      { "e2e/b.spec.ts": 5000, "e2e/c.spec.ts": 2000 },
    ];
    for (const [index, files] of shards.entries()) {
      const shard = await factory.TestRunShard.create({
        testRunId: testRun.id,
        index: index + 1,
      });
      await ingestTestReport(
        await shard.$fetchGraph("testRun"),
        createCtrfReport(
          Object.entries(files).map(([filePath, duration]) => ({
            name: "works",
            filePath,
            status: "passed",
            duration,
          })),
          { balanced: true, plannedTests: 2 },
        ),
      );
    }

    await testRunAnalysisJob.run(testRun.id, { logger });

    await expect(testRun.$query()).resolves.toMatchObject({
      status: "complete",
      balancing: "on",
      durationMs: 10_000,
      // Playwright gives a and b to the first shard: 4 seconds more of tests.
      balancingSavingMs: 4000,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });
});
