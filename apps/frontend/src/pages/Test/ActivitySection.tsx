import { useMemo } from "react";
import { useApolloClient, useSubscription } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { FileUpIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

import { CommentCard } from "@/containers/Comment/CommentCard";
import { applyCommentChange } from "@/containers/Comment/commentChangeCache";
import {
  getCommentThreads,
  type CommentThread,
} from "@/containers/Comment/commentThreads";
import { SubscribeToggleButton } from "@/containers/Comment/SubscribeToggleButton";
import { useHighlightedCommentId } from "@/containers/Comment/useHighlightedCommentId";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import {
  checkIsTestResolutionTrail,
  TestResolutionActivityItem,
} from "@/containers/Test/TestResolution";
import { DocumentType, graphql } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Activity, ActivityItem } from "@/ui/Activity";
import type { EditorValue } from "@/ui/Editor/Editor";
import { MentionableUsersProvider } from "@/ui/Editor/MentionableUsersContext";
import { StandaloneEditor } from "@/ui/Editor/StandaloneEditor";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { Time } from "@/ui/Time";
import { toast } from "@/ui/Toaster";
import { getMentionUser } from "@/ui/UserCard";
import { getErrorMessage } from "@/util/error";

import { useProjectParams } from "../Project/ProjectParams";

const _TestFragment = graphql(`
  fragment TestActivity_Test on Test {
    id
    createdAt
    subscribed
    members {
      ...UserCard_user
    }
    comments {
      ...CommentCard_Comment
    }
    trails {
      ...TestResolution_AuditTrail
    }
  }
`);

type Test = DocumentType<typeof _TestFragment>;
type AuditTrail = Test["trails"][number];
type Comment = Test["comments"][number];

const AddTestCommentMutation = graphql(`
  mutation TestActivity_addTestComment(
    $input: AddTestCommentInput!
    $accountSlug: String!
    $projectName: String!
  ) {
    addTestComment(input: $input) {
      id
      subscribed
      comments {
        ...CommentCard_Comment
      }
    }
  }
`);

const SubscribeToTestMutation = graphql(`
  mutation TestActivity_subscribeToTest($input: SubscribeToTestInput!) {
    subscribeToTest(input: $input) {
      id
      subscribed
    }
  }
`);

const UnsubscribeFromTestMutation = graphql(`
  mutation TestActivity_unsubscribeFromTest($input: UnsubscribeFromTestInput!) {
    unsubscribeFromTest(input: $input) {
      id
      subscribed
    }
  }
`);

const TestCommentChangedSubscription = graphql(`
  subscription TestActivity_testCommentChanged(
    $testId: ID!
    $accountSlug: String!
    $projectName: String!
  ) {
    testCommentChanged(testId: $testId) {
      type
      comment {
        id
        threadId
        ...CommentCard_Comment
      }
    }
  }
`);

/**
 * The test’s activity feed: when it was created, then its comment threads and
 * resolution events, oldest first, with a composer to start a new thread. Mirrors the build's
 * review activity, minus everything that only exists on a build (reviews,
 * snapshot references, draft comments).
 */
export function ActivitySection(props: { test: Test }) {
  const { test } = props;
  const params = useProjectParams();
  invariant(params, "Can't be used outside of a project route");
  const { accountSlug, projectName } = params;
  const client = useApolloClient();
  // Keep the feed live. Added comments are appended to the test's comment list
  // and deleted ones are evicted; updates (edits, reactions, resolve/reopen)
  // need no handling here — the normalized cache merges the changed fields in
  // place by comment id.
  useSubscription(TestCommentChangedSubscription, {
    variables: { testId: test.id, accountSlug, projectName },
    onData: ({ client, data }) => {
      const event = data.data?.testCommentChanged;
      if (!event) {
        return;
      }
      applyCommentChange({
        cache: client.cache,
        parent: { __typename: "Test", id: test.id },
        type: event.type,
        commentId: event.comment.id,
      });
    },
  });

  const canComment = useProjectPermission(ProjectPermission.Review);
  const threads = getCommentThreads(test.comments);
  const highlightedCommentId = useHighlightedCommentId(
    test.comments.map((comment) => comment.id),
  );
  const mentionableUsers = useMemo(
    () => test.members.map(getMentionUser),
    [test.members],
  );

  const postComment = async (input: {
    threadId?: string;
    body: EditorValue;
  }) => {
    await client.mutate({
      mutation: AddTestCommentMutation,
      variables: {
        input: { testId: test.id, ...input },
        accountSlug,
        projectName,
      },
    });
  };

  const handleSubmit = async (body: EditorValue) => {
    try {
      await postComment({ body });
    } catch (error) {
      toast.error(getErrorMessage(error));
      // Rethrow so the editor keeps the content and the user can retry.
      throw error;
    }
  };

  return (
    <MentionableUsersProvider value={mentionableUsers}>
      <Panel>
        <PanelHeader>
          <PanelTitle>Activity</PanelTitle>
          <TestSubscribeToggle test={test} />
        </PanelHeader>
        <div className="px-3 select-none">
          <Activity gap={false}>
            <ActivityItem icon={<FileUpIcon className="size-3.5" />}>
              Visual test created · <Time date={test.createdAt} />
            </ActivityItem>
            <AnimatePresence initial={false}>
              {getFeedItems({ threads, trails: test.trails }).map((item) =>
                item.type === "trail" ? (
                  <div key={`trail-${item.trail.id}`} className="pt-4">
                    <TestResolutionActivityItem
                      trail={item.trail}
                      accountSlug={accountSlug}
                      projectName={projectName}
                    />
                  </div>
                ) : (
                  <CommentRow
                    key={`comment-${item.thread.root.id}`}
                    comment={item.thread.root}
                    replies={item.thread.replies}
                    highlightedCommentId={highlightedCommentId}
                    canReply={canComment}
                    testId={test.id}
                    onReply={(body) =>
                      postComment({ threadId: item.thread.root.id, body })
                    }
                  />
                ),
              )}
            </AnimatePresence>
          </Activity>
          {canComment ? (
            <div className="-mx-1.5 mt-3 -mb-1.5">
              <StandaloneEditor
                onSubmit={handleSubmit}
                draftKey={`test.${test.id}.comment`}
                placeholder="Leave a comment…"
                submitLabel="Submit the comment"
                emptyMessage={{
                  title: "Comment required",
                  description: "Please add a comment before submitting.",
                }}
                aria-label="Add a comment"
              />
            </div>
          ) : null}
        </div>
      </Panel>
    </MentionableUsersProvider>
  );
}

/** Follow or unfollow the test's comments. */
function TestSubscribeToggle(props: { test: Test }) {
  const { test } = props;
  const client = useApolloClient();
  const handleToggle = (subscribed: boolean) =>
    subscribed
      ? client.mutate({
          mutation: SubscribeToTestMutation,
          variables: { input: { testId: test.id } },
          optimisticResponse: {
            subscribeToTest: {
              __typename: "Test",
              id: test.id,
              subscribed: true,
            },
          },
        })
      : client.mutate({
          mutation: UnsubscribeFromTestMutation,
          variables: { input: { testId: test.id } },
          optimisticResponse: {
            unsubscribeFromTest: {
              __typename: "Test",
              id: test.id,
              subscribed: false,
            },
          },
        });
  return (
    <SubscribeToggleButton
      subscribed={test.subscribed}
      onToggle={handleToggle}
      toastId={`test-subscription:${test.id}`}
      subscribedMessage="You will receive notifications for this visual test."
      unsubscribedMessage="You will no longer receive notifications for this visual test."
    />
  );
}

type FeedItem =
  | { type: "thread"; date: string; thread: CommentThread<Comment> }
  | { type: "trail"; date: string; trail: AuditTrail };

/**
 * Comment threads and resolution events, oldest first. The other trails of a
 * test belong to its changes, shown with each change.
 */
function getFeedItems(input: {
  threads: CommentThread<Comment>[];
  trails: AuditTrail[];
}): FeedItem[] {
  const items: FeedItem[] = [
    ...input.threads.map((thread): FeedItem => ({
      type: "thread",
      date: thread.root.date,
      thread,
    })),
    ...input.trails
      .filter(checkIsTestResolutionTrail)
      .map((trail): FeedItem => ({ type: "trail", date: trail.date, trail })),
  ];
  return items.sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );
}

/**
 * A thread in the feed. Carries its own top spacing (rather than relying on a
 * `space-y` gap) so a collapsing comment can shrink that spacing away as part of
 * its own height, keeping the delete animation smooth.
 */
function CommentRow(props: {
  comment: Comment;
  replies: Comment[];
  highlightedCommentId: string | null;
  canReply: boolean;
  testId: string;
  onReply: (body: EditorValue) => Promise<void>;
}) {
  const { comment, replies, highlightedCommentId, canReply, testId, onReply } =
    props;
  return (
    <motion.div
      className="pt-4 pb-px"
      style={{ overflowY: "clip" }}
      exit={{ height: 0, paddingTop: 0, opacity: 0 }}
      transition={{
        duration: 0.25,
        ease: [0.4, 0, 0.2, 1],
        opacity: { duration: 0.15 },
      }}
    >
      <CommentCard
        comment={comment}
        replies={replies}
        highlightedCommentId={highlightedCommentId}
        canReply={canReply}
        onReply={onReply}
        draftKeyPrefix={`test.${testId}`}
        // Wider than the activity column on purpose, flirting with the
        // panel's edge — the card carries its own inset.
        className="-mx-2.5"
      />
    </motion.div>
  );
}
