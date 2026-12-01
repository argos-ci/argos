import config from "@/config";
import { DiffRerun } from "@/database/models";
import { createModelJob } from "@/job-core";
import { getS3Client } from "@/storage";

import { runDiffRerun } from "./rerun";

/**
 * Compare a build's screenshots again with other diff settings. Its own queue,
 * so a rerun never delays the diffs of a build. Up to 100 comparisons one
 * after the other, each well under a second on usual screenshots.
 */
export const diffRerunJob = createModelJob(
  "diffRerun",
  DiffRerun,
  async (rerun) => {
    await runDiffRerun(rerun, {
      s3: getS3Client(),
      bucket: config.get("s3.screenshotsBucket"),
    });
  },
  { awaitable: true, ignoreMissing: true, timeout: 10 * 60_000 },
);
