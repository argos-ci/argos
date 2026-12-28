import { GitCommitIcon } from "@primer/octicons-react";

import { DocumentType, graphql } from "@/gql";
import { Tooltip } from "@/ui/Tooltip";
import { TooltipCard } from "@/ui/TooltipCard";

import { AccountAvatar } from "./AccountAvatar";

const _CommitInfoFragment = graphql(`
  fragment CommitInfo_Commit on Commit {
    sha
    title
    authorName
    authorAvatar {
      ...AccountAvatarFragment
    }
    mergedPullRequest {
      id
      title
    }
  }
`);

export type CommitInfoCommit = DocumentType<typeof _CommitInfoFragment>;

function CommitInfo(props: { commit: CommitInfoCommit; url: string | null }) {
  const { commit, url } = props;
  return (
    <TooltipCard
      icon={<GitCommitIcon className="text-low size-4" />}
      title={commit.title}
      suffix={<span className="font-mono">{commit.sha.slice(0, 7)}</span>}
      href={url}
      target="_blank"
      // What GitHub writes under the title of a merge commit.
      description={commit.mergedPullRequest?.title}
      details={
        commit.authorName ? (
          <>
            Authored by
            {commit.authorAvatar ? (
              <AccountAvatar
                avatar={commit.authorAvatar}
                className="size-4 shrink-0"
              />
            ) : null}
            <span className="min-w-0 truncate">{commit.authorName}</span>
          </>
        ) : null
      }
    />
  );
}

/**
 * Shows a commit's title and author when its trigger is hovered or focused,
 * like a pull request's. Nothing opens until Argos has recorded the title.
 */
export function CommitInfoTooltip(props: {
  /** Null when Argos has not recorded the commit: the trigger shows alone. */
  commit: CommitInfoCommit | null | undefined;
  /** The commit on the repository host, when the project has a repository. */
  url: string | null;
  children: React.ReactElement;
  open?: boolean;
}) {
  const { commit, url, children, open } = props;
  return (
    <Tooltip
      variant="info"
      disableHoverableContent={false}
      open={open}
      content={commit?.title ? <CommitInfo commit={commit} url={url} /> : null}
    >
      {children}
    </Tooltip>
  );
}
