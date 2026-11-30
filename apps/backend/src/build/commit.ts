import { Commit, type Build, type ScreenshotBucket } from "@/database/models";

export type BuildCommit = {
  sha: string;
  /** First line of the commit message. */
  title: string | null;
  authorName: string | null;
};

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

/**
 * The commit a build was run for, with the title and author recorded when the
 * build was created, if any.
 */
export async function getBuildCommit(args: {
  build: Build;
  compareScreenshotBucket: ScreenshotBucket;
}): Promise<BuildCommit> {
  const { build, compareScreenshotBucket } = args;
  const sha = getBuildCommitSha(build, compareScreenshotBucket);
  const commit = await Commit.query()
    .select("title", "authorName")
    .findOne({ projectId: build.projectId, sha });
  return {
    sha,
    title: commit?.title ?? null,
    authorName: commit?.authorName ?? null,
  };
}
