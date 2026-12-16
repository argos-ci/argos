import { TestRunShard } from "@/database/models";
import { createModelJob } from "@/job-core";

import { completeTestRunIfLastShard } from "./complete";
import { ingestTestReport } from "./ingest";
import { readReport } from "./storage";

/**
 * Read the report a shard uploaded and store what it holds, then complete the
 * run if it was the last one. Queued by `finalizeTestReport`, once the file is
 * in the bucket.
 */
export const testReportJob = createModelJob(
  "testReport",
  TestRunShard,
  async (shard) => {
    const shardWithRun = await shard.$fetchGraph("testRun");
    // Set on a retry after the ingest committed: nothing to download again.
    if (!shard.ingestedAt) {
      const report = await readReport({
        projectId: shardWithRun.testRun.projectId,
        shardId: shard.id,
        sha256: shard.sha256,
      });
      await ingestTestReport(shardWithRun, report);
    }
    await completeTestRunIfLastShard(shardWithRun.testRun);
  },
  {
    // A shard is pending from its creation, but only queued once finalized.
    queuedAtColumn: "finalizedAt",
    // Shards go with their run: retention, project deletion.
    ignoreMissing: true,
    timeout: 5 * 60 * 1000,
  },
);
