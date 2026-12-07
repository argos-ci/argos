import type { Build, BuildScreenshotBucket } from "@/database/models";

/**
 * The SHA of the commit a build was run for.
 *
 * On a pull request, CI checks out a test-merge commit that nobody wrote and no
 * branch contains: `prHeadCommit` is the commit that was pushed.
 */
export function getBuildCommitSha(
  build: Pick<Build, "prHeadCommit">,
  compareScreenshotBucket: Pick<BuildScreenshotBucket, "commit">,
): string {
  return build.prHeadCommit ?? compareScreenshotBucket.commit;
}
