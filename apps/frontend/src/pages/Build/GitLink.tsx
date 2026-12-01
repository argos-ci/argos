import {
  CommitInfoTooltip,
  type CommitInfoCommit,
} from "@/containers/CommitInfo";
import { Link } from "@/ui/Link";

/**
 * A git branch name linking to the branch on the repository host, or plain
 * monospace text when the repository URL is unknown.
 */
export function BranchLink(props: { repoUrl: string | null; branch: string }) {
  const { repoUrl, branch } = props;
  if (!repoUrl) {
    return <span className="font-mono">{branch}</span>;
  }
  return (
    <Link
      className="font-mono"
      href={`${repoUrl}/tree/${branch}`}
      target="_blank"
    >
      {branch}
    </Link>
  );
}

/**
 * A git commit SHA (shortened) linking to the commit on the repository host, or
 * plain text when the repository URL is unknown. With `details`, hovering it
 * shows the commit's title and author.
 */
export function CommitLink(props: {
  repoUrl: string | null;
  commit: string;
  details?: CommitInfoCommit;
}) {
  const { repoUrl, commit, details } = props;
  const shortCommit = commit.slice(0, 7);
  const url = repoUrl ? `${repoUrl}/commit/${commit}` : null;
  const link = url ? (
    <Link className="font-mono" href={url} target="_blank">
      {shortCommit}
    </Link>
  ) : (
    <span tabIndex={details ? 0 : undefined}>{shortCommit}</span>
  );
  if (!details) {
    return link;
  }
  return (
    <CommitInfoTooltip commit={details} url={url}>
      {link}
    </CommitInfoTooltip>
  );
}
