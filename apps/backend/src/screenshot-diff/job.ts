import config from "@/config";
import { ScreenshotDiff } from "@/database/models";
import { createModelJob } from "@/job-core";
import { getS3Client } from "@/storage";

import { computeScreenshotDiff } from "./computeScreenshotDiff";

export const job = createModelJob(
  "screenshotDiff",
  ScreenshotDiff,
  async (screenshotDiff) => {
    await computeScreenshotDiff(screenshotDiff, {
      s3: getS3Client(),
      bucket: config.get("s3.screenshotsBucket"),
    });
  },
  {
    timeout: 60_000,
    // A build pushes all its diffs at once, and a diff spends most of its time
    // waiting on S3 and the database (about 10 ms of CPU in 200 ms), so a
    // worker takes several. `comparisonMemory` in `diff/image` keeps their
    // decoded images within the worker's memory.
    prefetch: 3,
  },
);
