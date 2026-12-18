import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import type { TestRun, TestRunShard } from "@/database/models";
import { factory } from "@/database/testing";
import { uploadFileWithPostUrl } from "@/storage/testing";

import { CtrfReportSchema, type CtrfReport, type CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";
import { signReportUpload } from "./storage";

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

/**
 * A test run of one shard whose report is ingested, as if it was uploaded at
 * `createdAt`.
 */
export async function createIngestedTestRun(input: {
  projectId: string;
  tests: CtrfTest[];
  createdAt?: string;
  values?: Partial<TestRun> | undefined;
}) {
  const dates = input.createdAt ? { createdAt: input.createdAt } : {};
  const testRun = await factory.TestRun.create({
    projectId: input.projectId,
    ...dates,
    ...input.values,
  });
  const shard = await factory.TestRunShard.create({
    testRunId: testRun.id,
    ...dates,
  });
  await ingestTestReport(
    await shard.$fetchGraph("testRun"),
    createCtrfReport(input.tests),
  );
  return { testRun, shard };
}

/**
 * An analyzed run of two shards: the slowest one, and one of `fastestShardMs`,
 * as long as the slowest unless told otherwise.
 */
export async function createAnalyzedTestRun(
  values: Partial<TestRun> & {
    projectId: string;
    durationMs: number;
    fastestShardMs?: number;
    counts?: Partial<TestRunShard>;
  },
) {
  const { fastestShardMs = values.durationMs, counts, ...runValues } = values;
  const testRun = await factory.TestRun.create({
    status: "complete",
    shardTotal: 2,
    balancing: "off",
    balancingSavingMs: 0,
    duplicateTestCount: 0,
    unrunTestCount: 0,
    ...runValues,
  });
  await factory.TestRunShard.createMany(2, [
    {
      testRunId: testRun.id,
      index: 1,
      durationMs: values.durationMs,
      ...counts,
    },
    { testRunId: testRun.id, index: 2, durationMs: fastestShardMs },
  ]);
  return testRun;
}

/** A report as it is uploaded. */
export function createReportFile(report: object) {
  const bytes = gzipSync(JSON.stringify(report));
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** A shard of a run whose report is in the bucket. */
export async function createReportedShard(input: {
  testRun: TestRun;
  index: number;
  report: CtrfReport;
}): Promise<void> {
  const { testRun, index, report } = input;
  const { bytes, sha256 } = createReportFile(report);
  const shard = await factory.TestRunShard.create({
    testRunId: testRun.id,
    index,
    sha256,
  });
  const upload = await signReportUpload({
    projectId: testRun.projectId,
    shardId: shard.id,
    sha256,
    size: bytes.length,
  });
  await uploadFileWithPostUrl(upload, bytes, "application/gzip");
}
