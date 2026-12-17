import { useMemo } from "react";
import { useApolloClient } from "@apollo/client/react";
import clsx from "clsx";
import { BanIcon, FileUpIcon, MailCheckIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";

import { CommentThreadRow } from "@/containers/Comment/CommentThreadRow";
import {
  getCommentThreads,
  type CommentThread,
} from "@/containers/Comment/commentThreads";
import { SubscribeToggleButton } from "@/containers/Comment/SubscribeToggleButton";
import { useHighlightedCommentId } from "@/containers/Comment/useHighlightedCommentId";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { DocumentType, graphql } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Activity, ActivityItem } from "@/ui/Activity";
import type { MentionUser } from "@/ui/Editor/mention";
import { MentionableUsersProvider } from "@/ui/Editor/MentionableUsersContext";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { Time } from "@/ui/Time";
import { getMentionUser } from "@/ui/UserCard";
import { buildReviewDescriptors } from "@/util/build-review";

import { ActivityUserName } from "./ActivityRows";
import { AddCommentForm } from "./AddCommentForm";
import { BuildCommentCard } from "./BuildCommentCard";

const _BuildFragment = graphql(`
  fragment ReviewActivitySection_Build on Build {
    id
    createdAt
    concludedAt
    subscribed
    ...AddCommentForm_Build
    members {
      ...UserCard_user
    }
    reviews {
      id
      date
      state
      dismissedAt
      dismissedBy {
        ...UserCard_user
      }
      user {
        ...UserCard_user
      }
    }
    comments {
      ...BuildCommentCard_Comment
    }
  }
`);

const SubscribeToBuildMutation = graphql(`
  mutation ReviewActivitySection_subscribeToBuild(
    $input: SubscribeToBuildInput!
  ) {
    subscribeToBuild(input: $input) {
      id
      subscribed
    }
  }
`);

const UnsubscribeFromBuildMutation = graphql(`
  mutation ReviewActivitySection_unsubscribeFromBuild(
    $input: UnsubscribeFromBuildInput!
  ) {
    unsubscribeFromBuild(input: $input) {
      id
      subscribed
    }
  }
`);

type Build = DocumentType<typeof _BuildFragment>;
type Comment = Build["comments"][number];

type ActivityEntry =
  | { kind: "created"; date: string }
  | { kind: "ready"; date: string }
  | { kind: "review"; date: string; review: Build["reviews"][number] }
  | {
      kind: "review-dismissed";
      date: string;
      review: Build["reviews"][number];
    }
  | { kind: "comment"; date: string; thread: CommentThread<Comment> };

function getActivityEntries(build: Build): ActivityEntry[] {
  const entries: ActivityEntry[] = [{ kind: "created", date: build.createdAt }];
  if (build.concludedAt) {
    entries.push({ kind: "ready", date: build.concludedAt });
  }
  for (const review of build.reviews) {
    entries.push({ kind: "review", date: review.date, review });
    if (review.dismissedAt) {
      entries.push({
        kind: "review-dismissed",
        date: review.dismissedAt,
        review,
      });
    }
  }
  for (const thread of getCommentThreads(build.comments)) {
    entries.push({ kind: "comment", date: thread.root.date, thread });
  }
  return entries.sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );
}

/**
 * Stable key per activity entry so React keeps each row's component instance
 * tied to its data. Index keys would let a removed comment's state (e.g. its
 * delete animation) bleed onto the next row.
 */
function getActivityEntryKey(entry: ActivityEntry): string {
  switch (entry.kind) {
    case "created":
    case "ready":
      return entry.kind;
    case "review":
      return `review-${entry.review.id}`;
    case "review-dismissed":
      return `review-dismissed-${entry.review.id}`;
    case "comment":
      return `comment-${entry.thread.root.id}`;
  }
}

function toMentionUsers(members: Build["members"]): MentionUser[] {
  return members.map(getMentionUser);
}

export function ReviewActivitySection(props: { build: Build }) {
  const { build } = props;
  const canComment = useProjectPermission(ProjectPermission.Review);
  const entries = getActivityEntries(build);
  const highlightedCommentId = useHighlightedCommentId(
    build.comments.map((comment) => comment.id),
  );
  const mentionableUsers = useMemo(
    () => toMentionUsers(build.members),
    [build.members],
  );
  const body = (
    <>
      <Activity gap={false}>
        <AnimatePresence initial={false}>
          {entries.map((entry, index) => (
            <ActivityEntryRow
              key={getActivityEntryKey(entry)}
              entry={entry}
              highlightedCommentId={highlightedCommentId}
              isFirst={index === 0}
              buildId={build.id}
              canReply={canComment}
            />
          ))}
        </AnimatePresence>
      </Activity>
      {canComment ? (
        <div className="-mx-1.5 mt-3 -mb-1.5">
          <AddCommentForm build={build} />
        </div>
      ) : null}
    </>
  );
  return (
    <MentionableUsersProvider value={mentionableUsers}>
      <Panel>
        <PanelHeader>
          <PanelTitle>Activity</PanelTitle>
          <BuildSubscribeToggle build={build} />
        </PanelHeader>
        <div className="px-3 select-none">{body}</div>
      </Panel>
    </MentionableUsersProvider>
  );
}

/** Follow or unfollow the build's comments. */
function BuildSubscribeToggle(props: { build: Build }) {
  const { build } = props;
  const client = useApolloClient();
  const handleToggle = (subscribed: boolean) =>
    subscribed
      ? client.mutate({
          mutation: SubscribeToBuildMutation,
          variables: { input: { buildId: build.id } },
          optimisticResponse: {
            subscribeToBuild: {
              __typename: "Build",
              id: build.id,
              subscribed: true,
            },
          },
        })
      : client.mutate({
          mutation: UnsubscribeFromBuildMutation,
          variables: { input: { buildId: build.id } },
          optimisticResponse: {
            unsubscribeFromBuild: {
              __typename: "Build",
              id: build.id,
              subscribed: false,
            },
          },
        });
  return (
    <SubscribeToggleButton
      subscribed={build.subscribed}
      onToggle={handleToggle}
      toastId={`build-subscription:${build.id}`}
      subscribedMessage="You will receive notifications for this build."
      unsubscribedMessage="You will no longer receive notifications for this build."
    />
  );
}

function ActivityEntryRow(props: {
  entry: ActivityEntry;
  highlightedCommentId: string | null;
  isFirst: boolean;
  buildId: string;
  canReply: boolean;
}) {
  const { entry, highlightedCommentId, isFirst, buildId, canReply } = props;
  // Each row carries its own top spacing (rather than relying on a `space-y`
  // gap) so a collapsing comment can shrink that spacing away as part of its
  // own height, keeping the delete animation smooth.
  const spacing = isFirst ? undefined : "pt-4";

  if (entry.kind === "comment") {
    return (
      <CommentThreadRow className={spacing}>
        <BuildCommentCard
          buildId={buildId}
          comment={entry.thread.root}
          replies={entry.thread.replies}
          highlightedCommentId={highlightedCommentId}
          canReply={canReply}
        />
      </CommentThreadRow>
    );
  }

  const content = (() => {
    switch (entry.kind) {
      case "created":
        return (
          <ActivityItem icon={<FileUpIcon className="size-3.5" />}>
            Build created · <Time date={entry.date} />
          </ActivityItem>
        );
      case "ready":
        return (
          <ActivityItem icon={<MailCheckIcon className="size-3.5" />}>
            Build ready · <Time date={entry.date} />
          </ActivityItem>
        );
      case "review": {
        const { review } = entry;
        const descriptor = buildReviewDescriptors[review.state];
        const Icon = descriptor.icon;
        return (
          <ActivityItem
            icon={<Icon className={clsx("size-3.5", descriptor.textColor)} />}
          >
            <span className="font-medium">{descriptor.label}</span>
            {review.user && (
              <>
                {" by "}
                <ActivityUserName user={review.user} />
              </>
            )}
            {" · "}
            <Time date={entry.date} />
          </ActivityItem>
        );
      }
      case "review-dismissed": {
        const { review } = entry;
        return (
          <ActivityItem icon={<BanIcon className="text-low size-3.5" />}>
            <span className="font-medium">Review dismissed</span>
            {review.dismissedBy ? (
              <>
                {" by "}
                <ActivityUserName user={review.dismissedBy} />
              </>
            ) : null}
            {review.user ? (
              <>
                {" for "}
                <ActivityUserName user={review.user} />
              </>
            ) : null}
            {" · "}
            <Time date={entry.date} />
          </ActivityItem>
        );
      }
    }
  })();

  return <div className={spacing}>{content}</div>;
}
