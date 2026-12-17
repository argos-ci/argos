import { useMemo } from "react";
import { invariant } from "@argos/util/invariant";
import { AnimatePresence } from "motion/react";

import {
  getCommentThreads,
  type CommentThread,
} from "@/containers/Comment/commentThreads";
import { useHighlightedCommentId } from "@/containers/Comment/useHighlightedCommentId";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { graphql, type DocumentType } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Activity } from "@/ui/Activity";
import { MentionableUsersProvider } from "@/ui/Editor/MentionableUsersContext";
import { Panel, PanelHeader, PanelLink, PanelTitle } from "@/ui/Panel";
import { getMentionUser } from "@/ui/UserCard";

import type { Diff } from "../BuildDiffState";
import { getBuildOverviewURL, useBuildParams } from "../BuildParams";
import {
  ChangeTrailItem,
  CommentThreadRow,
  SnapshotCreatedItem,
} from "./ActivityRows";
import { AddCommentForm } from "./AddCommentForm";
import { useBuildActivityUpdates } from "./useBuildActivityUpdates";

const _BuildFragment = graphql(`
  fragment SnapshotActivitySection_Build on Build {
    id
    ...AddCommentForm_Build
    members {
      ...UserCard_user
    }
    comments {
      ...BuildCommentCard_Comment
    }
  }
`);

const _TestFragment = graphql(`
  fragment SnapshotActivitySection_Test on Test {
    id
    createdAt
  }
`);

const _TestChangeFragment = graphql(`
  fragment SnapshotActivitySection_TestChange on TestChange {
    id
    trails {
      ...Test_AuditTrail
    }
  }
`);

type Build = DocumentType<typeof _BuildFragment>;
type Test = DocumentType<typeof _TestFragment>;
type Trail = DocumentType<typeof _TestChangeFragment>["trails"][number];
type Thread = CommentThread<Build["comments"][number]>;

/**
 * Whether a thread is about the snapshot. One on its ARIA tree is: the tree is
 * a snapshot of its own, shown as another view of its parent.
 */
function checkIsThreadOnSnapshot(
  thread: Thread,
  snapshot: Pick<Diff, "id" | "name">,
): boolean {
  const { screenshotDiff } = thread.root;
  return (
    screenshotDiff?.id === snapshot.id ||
    screenshotDiff?.parentName === snapshot.name
  );
}

/**
 * Whether a comment of the build is about something else than the snapshot, so
 * that its activity doesn't show it.
 */
export function checkIsCommentElsewhere(
  build: Pick<Build, "comments">,
  snapshot: Pick<Diff, "id" | "name">,
  commentId: string,
): boolean {
  const thread = getCommentThreads(build.comments).find(({ root, replies }) =>
    [root, ...replies].some((comment) => comment.id === commentId),
  );
  return Boolean(thread && !checkIsThreadOnSnapshot(thread, snapshot));
}

type Entry =
  | { kind: "created"; date: string; test: Test }
  | { kind: "trail"; date: string; trail: Trail }
  | { kind: "comment"; date: string; thread: Thread };

function getEntries(diff: Diff, threads: Thread[]): Entry[] {
  const entries: Entry[] = [
    ...(diff.change?.trails ?? []).map((trail): Entry => ({
      kind: "trail",
      date: trail.date,
      trail,
    })),
    ...threads.map((thread): Entry => ({
      kind: "comment",
      date: thread.root.date,
      thread,
    })),
  ];
  if (diff.test) {
    entries.push({
      kind: "created",
      date: diff.test.createdAt,
      test: diff.test,
    });
  }
  return entries.sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );
}

/**
 * What happened to one snapshot: its own history and the comments of the build
 * about it. The rest of the build's activity is on its overview.
 */
export function SnapshotActivitySection(props: { build: Build; diff: Diff }) {
  const { build, diff } = props;
  const params = useBuildParams();
  invariant(params, "The URL of the build page names no build");
  useBuildActivityUpdates(build.id);
  const canComment = useProjectPermission(ProjectPermission.Review);
  const mentionableUsers = useMemo(
    () => build.members.map(getMentionUser),
    [build.members],
  );
  const threads = getCommentThreads(build.comments).filter((thread) =>
    checkIsThreadOnSnapshot(thread, diff),
  );
  const commentIds = threads.flatMap(({ root, replies }) =>
    [root, ...replies].map((comment) => comment.id),
  );
  const highlightedCommentId = useHighlightedCommentId(commentIds);
  return (
    <MentionableUsersProvider value={mentionableUsers}>
      <SnapshotActivityCard
        otherCommentCount={build.comments.length - commentIds.length}
        buildHref={getBuildOverviewURL(params)}
      >
        {/* Keyed by the snapshot: the threads of the one before would collapse
            as if they had been deleted. */}
        <Activity key={diff.id} gap={false}>
          <AnimatePresence initial={false}>
            {getEntries(diff, threads).map((entry, index) => {
              const spacing = index === 0 ? undefined : "pt-4";
              switch (entry.kind) {
                case "created":
                  return (
                    <div key="created" className={spacing}>
                      <SnapshotCreatedItem date={entry.date} />
                    </div>
                  );
                case "trail":
                  return (
                    <div key={`trail-${entry.trail.id}`} className={spacing}>
                      <ChangeTrailItem {...entry.trail} />
                    </div>
                  );
                case "comment":
                  return (
                    <CommentThreadRow
                      key={`comment-${entry.thread.root.id}`}
                      className={spacing}
                      buildId={build.id}
                      comment={entry.thread.root}
                      replies={entry.thread.replies}
                      highlightedCommentId={highlightedCommentId}
                      canReply={canComment}
                      reference="anchor"
                    />
                  );
              }
            })}
          </AnimatePresence>
        </Activity>
        {canComment ? (
          <div className="-mx-1.5 mt-3 -mb-1.5">
            <AddCommentForm key={diff.id} build={build} snapshot={diff} />
          </div>
        ) : null}
      </SnapshotActivityCard>
    </MentionableUsersProvider>
  );
}

export function SnapshotActivityCard(props: {
  /** Comments of the build that are not about this snapshot. */
  otherCommentCount: number;
  buildHref: string;
  children: React.ReactNode;
}) {
  const { otherCommentCount, buildHref, children } = props;
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Activity</PanelTitle>
        <PanelLink href={buildHref}>
          {otherCommentCount > 0
            ? `${otherCommentCount} more ${otherCommentCount === 1 ? "comment" : "comments"} on the build`
            : "See build activity"}
        </PanelLink>
      </PanelHeader>
      <div className="px-3 select-none">{children}</div>
    </Panel>
  );
}
