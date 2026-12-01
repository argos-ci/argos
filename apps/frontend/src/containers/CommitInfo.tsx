import { GitCommitIcon } from "@primer/octicons-react";

import { DocumentType, graphql } from "@/gql";
import { Tooltip } from "@/ui/Tooltip";

import { AccountAvatar } from "./AccountAvatar";

const _CommitInfoFragment = graphql(`
  fragment CommitInfo_Commit on Commit {
    sha
    title
    authorName
    authorAvatar {
      ...AccountAvatarFragment
    }
  }
`);

export type CommitInfoCommit = DocumentType<typeof _CommitInfoFragment>;

function CommitInfo(props: { commit: CommitInfoCommit; url: string | null }) {
  const { commit, url } = props;
  const label = (
    <>
      {commit.title}{" "}
      <span className="text-low font-mono font-normal">
        {commit.sha.slice(0, 7)}
      </span>
    </>
  );
  return (
    <div className="flex gap-2">
      <div className="text-low mt-1 flex shrink-0">
        <GitCommitIcon className="size-4" />
      </div>
      {/* `min-w-0` lets the title wrap within the tooltip instead of running
          past its rounded corner. */}
      <div className="min-w-0">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:bg-hover block rounded-sm px-1 wrap-break-word"
          >
            {label}
          </a>
        ) : (
          <div className="px-1 wrap-break-word">{label}</div>
        )}
        {commit.authorName ? (
          <div className="text-low flex items-center gap-1 px-1">
            Authored by
            {commit.authorAvatar ? (
              <AccountAvatar
                avatar={commit.authorAvatar}
                className="size-4 shrink-0"
              />
            ) : null}
            <span className="min-w-0 truncate">{commit.authorName}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Shows a commit's title and author when its trigger is hovered or focused,
 * like a pull request's. Nothing opens until Argos has recorded the title.
 */
export function CommitInfoTooltip(props: {
  commit: CommitInfoCommit;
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
      content={commit.title ? <CommitInfo commit={commit} url={url} /> : null}
    >
      {children}
    </Tooltip>
  );
}
