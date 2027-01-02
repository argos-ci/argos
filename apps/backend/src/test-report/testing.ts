import { createHash, randomInt } from "node:crypto";
import { gzipSync } from "node:zlib";
import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import {
  TestCase,
  type Project,
  type TestRun,
  type TestRunShard,
} from "@/database/models";
import { factory } from "@/database/testing";
import { uploadFileWithPostUrl } from "@/storage/testing";

import { CtrfReportSchema, type CtrfReport, type CtrfTest } from "./ctrf";
import { ingestTestReport } from "./ingest";
import { signReportUpload } from "./storage";

/** A test of its own file, `<name>.spec.ts`, that passed on its first attempt. */
export function passed(
  name: string,
  duration: number,
  variant?: string,
): CtrfTest {
  return {
    name,
    filePath: `${name}.spec.ts`,
    status: "passed",
    duration,
    ...(variant ? { extra: { argos: { variant } } } : {}),
  };
}

/** A test that failed on every attempt. */
export function failed(name: string): CtrfTest {
  return { ...passed(name, 100), status: "failed" };
}

/** A test that passed on a retry, in 200 ms. */
export function flaky(name: string, variant?: string): CtrfTest {
  return {
    ...passed(name, 100, variant),
    retries: 1,
    retryAttempts: [{ status: "failed", duration: 100 }],
  };
}

/** The test case ingested for a test built by {@link passed} and the others. */
export async function findIngestedTestCase(project: Project, name: string) {
  const testCase = await TestCase.query().findOne({
    projectId: project.id,
    kind: "test",
    file: `${name}.spec.ts`,
  });
  invariant(testCase, "The test was not ingested");
  return testCase;
}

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
 * as long as the slowest unless told otherwise. Each only ran tests, one after
 * the other.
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
      testDurationMs: values.durationMs,
      ...counts,
    },
    {
      testRunId: testRun.id,
      index: 2,
      durationMs: fastestShardMs,
      testDurationMs: fastestShardMs,
    },
  ]);
  return testRun;
}

/** Billable test minutes already counted, without the run they come from. */
export async function countTestMinutes(input: {
  projectId: string;
  minutes: number;
  suite?: string;
  ranAt?: Date;
  countedAt?: Date;
}): Promise<void> {
  const { ranAt = new Date(), countedAt = ranAt } = input;
  await knex("billable_test_run_usage").insert({
    testRunId: randomInt(2 ** 47),
    projectId: input.projectId,
    suite: input.suite ?? "playwright",
    ranAt: ranAt.toISOString(),
    countedAt: countedAt.toISOString(),
    testDurationMs: input.minutes * 60_000,
  });
}

/** A report as it is uploaded. */
export function createReportFile(report: object) {
  const bytes = gzipSync(JSON.stringify(report));
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** A shard of a run whose report is in the bucket, and ingested. */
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
  await ingestTestReport(await shard.$fetchGraph("testRun"), report);
}
