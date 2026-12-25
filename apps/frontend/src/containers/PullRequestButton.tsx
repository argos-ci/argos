import {
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
} from "@primer/octicons-react";
import { clsx } from "clsx";

import { DocumentType, graphql } from "@/gql";
import { PullRequestState } from "@/gql/graphql";
import { Button, ButtonIcon, ButtonSize, LinkButton } from "@/ui/Button";
import { Time } from "@/ui/Time";
import { Tooltip } from "@/ui/Tooltip";
import { TooltipCard } from "@/ui/TooltipCard";
import { lowTextColorClassNames, type UIColor } from "@/util/colors";

import { AccountAvatar } from "./AccountAvatar";

const _PullRequestStatusFragment = graphql(`
  fragment PullRequestStatus_PullRequest on PullRequest {
    draft
    merged
    state
  }
`);

export function getPullRequestStatus(
  pullRequest: DocumentType<typeof _PullRequestStatusFragment>,
): {
  label: string;
  color: UIColor;
  icon: React.ComponentType<{ className?: string }>;
} {
  if (pullRequest.merged) {
    return { label: "Merged", color: "primary", icon: GitMergeIcon };
  }
  if (pullRequest.draft) {
    return { label: "Draft", color: "neutral", icon: GitPullRequestDraftIcon };
  }
  if (pullRequest.state === PullRequestState.Closed) {
    return { label: "Closed", color: "danger", icon: GitPullRequestClosedIcon };
  }
  return { label: "Open", color: "success", icon: GitPullRequestIcon };
}

function PullRequestStatusIcon(props: {
  pullRequest: DocumentType<typeof _PullRequestStatusFragment>;
}) {
  const { icon: Icon, color } = getPullRequestStatus(props.pullRequest);
  return (
    <ButtonIcon className={lowTextColorClassNames[color]}>
      <Icon />
    </ButtonIcon>
  );
}

const _PullRequestActivityFragment = graphql(`
  fragment PullRequestActivity_PullRequest on PullRequest {
    __typename
    draft
    merged
    mergedAt
    closedAt
    state
    date
    ... on GithubPullRequest {
      creator {
        id
        login
        name
        avatar {
          ...AccountAvatarFragment
        }
      }
    }
  }
`);

export function PullRequestActivity(props: {
  pullRequest: DocumentType<typeof _PullRequestActivityFragment>;
}) {
  const { pullRequest } = props;
  if (pullRequest.merged && pullRequest.mergedAt) {
    return (
      <>
        Merged <Time date={pullRequest.mergedAt} tooltip="title" />
      </>
    );
  }
  if (pullRequest.state === PullRequestState.Closed && pullRequest.closedAt) {
    return (
      <>
        Closed <Time date={pullRequest.closedAt} tooltip="title" />
      </>
    );
  }
  if (!pullRequest.date) {
    return null;
  }
  // Only GitHub tells who opened the pull request.
  const creator =
    pullRequest.__typename === "GithubPullRequest" ? pullRequest.creator : null;
  return (
    <>
      {pullRequest.draft ? "Draft opened" : "Opened"}{" "}
      <Time date={pullRequest.date} tooltip="title" />
      {creator && (
        <>
          {" "}
          by
          <AccountAvatar avatar={creator.avatar} className="size-4" />
          <span>{creator.name || creator.login}</span>
        </>
      )}
    </>
  );
}

const _PullRequestInfoFragment = graphql(`
  fragment PullRequestInfo_PullRequest on PullRequest {
    title
    number
    date
    url
    ...PullRequestStatus_PullRequest
    ...PullRequestActivity_PullRequest
  }
`);

function PullRequestInfo(props: {
  pullRequest: DocumentType<typeof _PullRequestInfoFragment>;
}) {
  const { pullRequest } = props;
  if (!pullRequest.title || !pullRequest.date) {
    return null;
  }
  return (
    <TooltipCard
      icon={<PullRequestStatusIcon pullRequest={pullRequest} />}
      title={pullRequest.title}
      suffix={`#${pullRequest.number}`}
      href={pullRequest.url}
      details={<PullRequestActivity pullRequest={pullRequest} />}
    />
  );
}

/**
 * Shows a pull request's full title and where it stands when its trigger is
 * hovered or focused.
 */
export function PullRequestInfoTooltip(props: {
  pullRequest: DocumentType<typeof _PullRequestInfoFragment>;
  children: React.ReactElement;
}) {
  const { pullRequest } = props;
  return (
    <Tooltip
      variant="info"
      disableHoverableContent={false}
      content={
        !pullRequest.title || !pullRequest.date ? null : (
          <PullRequestInfo pullRequest={props.pullRequest} />
        )
      }
    >
      {props.children}
    </Tooltip>
  );
}

const _PullRequestButtonFragment = graphql(`
  fragment PullRequestButton_PullRequest on PullRequest {
    title
    number
    url
    ...PullRequestStatus_PullRequest
    ...PullRequestInfo_PullRequest
  }
`);

export function PullRequestButton(props: {
  pullRequest: DocumentType<typeof _PullRequestButtonFragment>;
  size?: ButtonSize;
  className?: string;
  target?: string;
  emulateLink?: boolean;
}) {
  const { pullRequest } = props;
  const ButtonComponent = props.emulateLink ? Button : LinkButton;
  return (
    // Prevent default is not possible with React Aria, so we do a trick here
    <div
      className="contents"
      onClickCapture={
        props.emulateLink
          ? (event) => {
              if (
                event.target instanceof HTMLElement &&
                event.currentTarget.contains(event.target)
              ) {
                event.preventDefault();
              }
            }
          : undefined
      }
    >
      <PullRequestInfoTooltip pullRequest={pullRequest}>
        <ButtonComponent
          variant="secondary"
          size={props.size}
          className={clsx("min-w-0 cursor-pointer", props.className)}
          onClick={
            props.emulateLink
              ? (event) => {
                  window.open(
                    pullRequest.url,
                    event.metaKey || event.ctrlKey
                      ? "_blank"
                      : props.target || "_self",
                  );
                }
              : undefined
          }
          href={props.emulateLink ? undefined : pullRequest.url}
          target={props.emulateLink ? undefined : props.target}
        >
          <PullRequestStatusIcon pullRequest={pullRequest} />
          {pullRequest.title ? (
            <span className="flex max-w-prose min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate">
                {pullRequest.title}
              </span>
              <span className="text-low font-normal">
                #{pullRequest.number}
              </span>
            </span>
          ) : (
            <>#{pullRequest.number}</>
          )}
        </ButtonComponent>
      </PullRequestInfoTooltip>
    </div>
  );
}

/**
 * The pull request reduced to its state and its number, for where its title
 * has no room: the way back to it from a phone's build header.
 */
export function PullRequestNumberButton(props: {
  pullRequest: DocumentType<typeof _PullRequestButtonFragment>;
  className?: string;
}) {
  const { pullRequest } = props;
  return (
    <LinkButton
      variant="secondary"
      size="small"
      className={clsx("shrink-0 tabular-nums", props.className)}
      href={pullRequest.url}
      aria-label={`Pull request #${pullRequest.number}`}
    >
      <PullRequestStatusIcon pullRequest={pullRequest} />#{pullRequest.number}
    </LinkButton>
  );
}
