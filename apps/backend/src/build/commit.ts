import { setTimeout as delay } from "node:timers/promises";

import { Commit, type Build, type ScreenshotBucket } from "@/database/models";

export type BuildCommit = Pick<Commit, "sha" | "title" | "authorName">;

/**
 * How long a notification waits for the fetch of its commit, well within the
 * 20s the job sending it may run.
 */
const FETCH_WAIT = 5_000;

const FETCH_POLL_INTERVAL = 250;

/**
 * The SHA of the commit a build was run for.
 *
 * On a pull request, CI checks out a test-merge commit that nobody wrote and no
 * branch contains: `prHeadCommit` is the commit that was pushed.
 */
export function getBuildCommitSha(
  build: Pick<Build, "prHeadCommit">,
  compareScreenshotBucket: Pick<ScreenshotBucket, "commit">,
): string {
  return build.prHeadCommit ?? compareScreenshotBucket.commit;
}

function findCommit(projectId: string, sha: string) {
  return Commit.query()
    .select("title", "authorName", "jobStatus")
    .findOne({ projectId, sha });
}

/**
 * The commit a build was run for, with the title and author recorded when the
 * build was created, if any.
 *
 * A build can complete before the fetch queued at its creation has run (a
 * skipped build completes at once), so this waits a little for a fetch still
 * pending.
 */
export async function getBuildCommit(args: {
  build: Build;
  compareScreenshotBucket: ScreenshotBucket;
}): Promise<BuildCommit> {
  const { build, compareScreenshotBucket } = args;
  const sha = getBuildCommitSha(build, compareScreenshotBucket);
  const deadline = Date.now() + FETCH_WAIT;
  let commit = await findCommit(build.projectId, sha);
  while (
    (commit?.jobStatus === "pending" || commit?.jobStatus === "progress") &&
    Date.now() < deadline
  ) {
    await delay(FETCH_POLL_INTERVAL);
    commit = await findCommit(build.projectId, sha);
  }
  return {
    sha,
    title: commit?.title ?? null,
    authorName: commit?.authorName ?? null,
  };
}
