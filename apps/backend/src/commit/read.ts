import { getBuildCommitSha } from "@/build/commit";
import type { Build, BuildScreenshotBucket, Commit } from "@/database/models";

import { commitJob } from "./job";

/**
 * How long a notification waits for the fetch of its commit, well within the
 * 20s the job sending it may run.
 */
const FETCH_WAIT = 5_000;

export type BuildCommit = Pick<Commit, "sha" | "title" | "authorName">;

/**
 * The commit a build was run for, with its title and author once recorded.
 *
 * A build can complete before the fetch queued at its creation has run (a
 * skipped build completes at once), so this waits a little for that fetch.
 */
export async function getBuildCommit(args: {
  build: Build;
  compareScreenshotBucket: BuildScreenshotBucket;
}): Promise<BuildCommit> {
  const { build, compareScreenshotBucket } = args;
  const sha = getBuildCommitSha(build, compareScreenshotBucket);
  const commit = await commitJob.findSettled(
    { projectId: build.projectId, sha },
    { timeout: FETCH_WAIT },
  );
  return {
    sha,
    title: commit?.title ?? null,
    authorName: commit?.authorName ?? null,
  };
}
