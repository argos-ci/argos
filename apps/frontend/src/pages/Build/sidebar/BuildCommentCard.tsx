import { useMemo } from "react";
import { useApolloClient } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";

import { CommentCard } from "@/containers/Comment/CommentCard";
import { getImageAnchor } from "@/containers/Comment/imageAnchor";
import { DocumentType, graphql } from "@/gql";
import { createHandleCommentsPrompt } from "@/pages/Build/BuildCommentsPrompt";
import { useBuildParams } from "@/pages/Build/BuildParams";
import { useProjectParams } from "@/pages/Project/ProjectParams";
import type { EditorValue } from "@/ui/Editor/Editor";

import {
  CommentAnchorReference,
  CommentScreenshotReference,
  useGoToCommentDiff,
} from "./CommentScreenshotReference";

/**
 * Every mutation and subscription writing a comment of a build reads it through
 * this fragment. A field the build page wants on a comment goes here: asked for
 * elsewhere, it is missing from a new comment, and the page refetches the build.
 */
const _CommentFragment = graphql(`
  fragment BuildCommentCard_Comment on Comment {
    id
    screenshotDiff {
      id
      parentName
      ...CommentScreenshotReference_ScreenshotDiff
    }
    anchor {
      ...CommentScreenshotReference_CommentAnchor
    }
    ...CommentCard_Comment
  }
`);

type Comment = DocumentType<typeof _CommentFragment>;

const AddReplyMutation = graphql(`
  mutation BuildCommentCard_addBuildComment(
    $input: AddBuildCommentInput!
    $accountSlug: String!
    $projectName: String!
  ) {
    addBuildComment(input: $input) {
      id
      comments {
        ...BuildCommentCard_Comment
      }
    }
  }
`);

/**
 * A comment thread on a build: the shared {@link CommentCard} wired to the build
 * reply mutation and to the snapshot the thread points at.
 */
export function BuildCommentCard(props: {
  buildId: string;
  comment: Comment;
  replies?: Comment[];
  highlightedCommentId: string | null;
  canReply: boolean;
  /** Extra classes on the card root, e.g. the sidebar's edge-to-edge margins. */
  className?: string;
  /**
   * What the header says of where the thread points: its snapshot (default),
   * only the spot on it when the surroundings already name the snapshot, or
   * nothing when the thread is rendered on that very spot.
   */
  reference?: "snapshot" | "anchor" | "none";
  /**
   * Drop the card's own border/background/rounding so a surrounding container
   * (e.g. a floating popover on the screenshot) can provide that chrome.
   */
  embedded?: boolean;
  /**
   * Focus the reply composer on mount. Used when the thread opens in a floating
   * popover, where replying is the primary action.
   */
  autoFocusReply?: boolean;
}) {
  const { buildId, comment, reference = "snapshot", ...cardProps } = props;
  const projectParams = useProjectParams();
  invariant(projectParams);
  const buildParams = useBuildParams();
  const client = useApolloClient();

  // Threads live on the build page, but also in a popover on the screenshot,
  // where the route still names the build — the prompt needs its number to tell
  // the agent which build to read.
  const threadPrompt = useMemo(
    () =>
      buildParams
        ? createHandleCommentsPrompt({
            accountSlug: buildParams.accountSlug,
            projectName: buildParams.projectName,
            buildNumber: buildParams.buildNumber,
            threadId: comment.id,
          })
        : undefined,
    [buildParams, comment.id],
  );

  const anchor = comment.anchor ?? null;
  const screenshotDiff = comment.screenshotDiff ?? null;
  const goToDiff = useGoToCommentDiff({
    commentId: comment.id,
    screenshotDiff,
    anchor,
  });

  const handleReply = async (body: EditorValue) => {
    await client.mutate({
      mutation: AddReplyMutation,
      variables: {
        input: { buildId, threadId: comment.id, body },
        accountSlug: projectParams.accountSlug,
        projectName: projectParams.projectName,
      },
    });
  };

  const getScreenshotReference = () => {
    if (!screenshotDiff || !goToDiff) {
      return null;
    }
    switch (reference) {
      case "none":
        return null;
      case "anchor": {
        // Only a spot on an image has a thread to open there: one on a line
        // range already shows under its lines.
        const onNavigate = getImageAnchor(anchor) ? goToDiff : null;
        return anchor
          ? {
              node: (
                <CommentAnchorReference anchor={anchor} onOpen={onNavigate} />
              ),
              onNavigate,
            }
          : null;
      }
      case "snapshot":
        return {
          node: (
            <CommentScreenshotReference
              commentId={comment.id}
              screenshotDiff={screenshotDiff}
              anchor={anchor}
            />
          ),
          onNavigate: goToDiff,
        };
    }
  };

  return (
    <CommentCard
      {...cardProps}
      comment={comment}
      onReply={handleReply}
      threadPrompt={threadPrompt}
      draftKeyPrefix={`build.${buildId}`}
      screenshotReference={getScreenshotReference()}
    />
  );
}
