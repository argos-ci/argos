/** The pull request a merge commit names. */
export type MergedPullRequestRef = { number: number; headRef: string };

const MERGE_COMMIT_TITLE =
  /^Merge pull request #(\d{1,9}) from [^\s/]+\/(\S+)$/;

/**
 * Read the pull request out of the title GitHub gives a merge commit by
 * default: `Merge pull request #<number> from <owner>/<branch>`.
 */
export function parseMergeCommitTitle(
  title: string,
): MergedPullRequestRef | null {
  const match = MERGE_COMMIT_TITLE.exec(title.trim());
  const headRef = match?.[2];
  if (!headRef) {
    return null;
  }
  return { number: Number(match[1]), headRef };
}
