import { factory } from "@/database/testing";

import {
  CtrfReportSchema,
  type ArgosFile,
  type CtrfReport,
  type CtrfTest,
} from "./ctrf";
import { ingestTestReport } from "./ingest";

/** A CTRF report of these tests, as a reporter would upload it. */
export function createCtrfReport(
  tests: CtrfTest[],
  files?: ArgosFile[],
): CtrfReport {
  return CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: { name: "playwright", version: "1.66.0" },
      summary: { start: 1_765_700_000_000, stop: 1_765_700_010_000 },
      tests,
      ...(files ? { extra: { argos: { files } } } : {}),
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
  await ingestTestReport(
    await shard.$fetchGraph("testRun"),
    createCtrfReport(input.tests),
  );
  return { testRun, shard };
}
