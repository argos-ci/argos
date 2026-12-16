import type { TestRunShard } from "@/database/models";
import { factory } from "@/database/testing";

import { completeTestRunIfLastShard } from "./complete";
import { CtrfReportSchema, type CtrfReport, type CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";

/** A CTRF report of these tests, as a reporter would upload it. */
export function createCtrfReport(
  tests: CtrfTest[],
  argos: { balanced?: boolean; plannedTests?: number } = {},
): CtrfReport {
  return CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: { name: "playwright", version: "1.66.0" },
      summary: { start: 1_765_700_000_000, stop: 1_765_700_010_000 },
      tests,
      extra: { argos },
    },
  });
}

/** Ingest the report of a shard as its job does, without the bucket. */
export async function ingestShardReport(
  shard: TestRunShard,
  report: CtrfReport,
): Promise<void> {
  const shardWithRun = await shard.$fetchGraph("testRun");
  await ingestTestReport(shardWithRun, report);
  await completeTestRunIfLastShard(shardWithRun.testRun);
}

/**
 * A test run of one shard whose report is ingested, as if it was uploaded at
 * `createdAt`.
 */
export async function createIngestedTestRun(input: {
  projectId: string;
  tests: CtrfTest[];
  createdAt?: string;
}) {
  const dates = input.createdAt ? { createdAt: input.createdAt } : {};
  const testRun = await factory.TestRun.create({
    projectId: input.projectId,
    ...dates,
  });
  const shard = await factory.TestRunShard.create({
    testRunId: testRun.id,
    ...dates,
  });
  await ingestShardReport(shard, createCtrfReport(input.tests));
  return { testRun, shard };
}
