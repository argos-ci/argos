import { TestRunShard } from "@/database/models";
import { createModelJob } from "@/job-core";

import { ingestTestReport } from "./ingest";
import { normalizeTestReport } from "./normalize";
import { readReport } from "./storage";

/**
 * Read the report a shard uploaded and store what it holds. Queued by
 * `finalizeTestReport`, once the file is in the bucket.
 */
export const testReportJob = createModelJob(
  "testReport",
  TestRunShard,
  async (shard) => {
    const { testRun } = await shard.$fetchGraph("testRun");
    const report = await readReport({
      projectId: testRun.projectId,
      shardId: shard.id,
    });
    await ingestTestReport({
      shard,
      testRun,
      ...normalizeTestReport(report),
    });
  },
  // A shard is pending from its creation, but only queued once finalized.
  { queuedAtColumn: "finalizedAt", timeout: 5 * 60 * 1000 },
);
