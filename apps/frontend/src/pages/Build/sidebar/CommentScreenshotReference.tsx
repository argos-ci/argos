import { useSetAtom } from "jotai/react";
import { MapPinIcon, SquareDashedIcon } from "lucide-react";

import {
  commentsVisibleAtom,
  requestedScreenshotCommentIdAtom,
} from "@/containers/Build/CommentTool";
import { getImageAnchor } from "@/containers/Comment/imageAnchor";
import { DocumentType, graphql } from "@/gql";

import { useBuildDiffState } from "../BuildDiffState";
import { ScreenshotDiffThumbnail } from "./ScreenshotDiffThumbnail";

const _ScreenshotDiffFragment = graphql(`
  fragment CommentScreenshotReference_ScreenshotDiff on ScreenshotDiff {
    id
    name
    ...ScreenshotDiffThumbnail_ScreenshotDiff
  }
`);

type ScreenshotDiff = DocumentType<typeof _ScreenshotDiffFragment>;

const _CommentAnchorFragment = graphql(`
  fragment CommentScreenshotReference_CommentAnchor on CommentAnchor {
    ...ImageAnchor_CommentAnchor
    ... on CommentLinesAnchor {
      from
      to
    }
  }
`);

type CommentAnchor = DocumentType<typeof _CommentAnchorFragment>;

/** Short human label for a comment on a line range. */
function getLinesLabel(anchor: CommentAnchor | null): string | null {
  if (anchor?.__typename !== "CommentLinesAnchor") {
    return null;
  }
  return anchor.from === anchor.to
    ? `Line ${anchor.from}`
    : `Lines ${anchor.from}-${anchor.to}`;
}

/** How a comment on a spot of an image is marked. */
function getImageAnchorMark(anchor: CommentAnchor | null) {
  switch (getImageAnchor(anchor)?.type) {
    case "point":
      return { icon: MapPinIcon, label: "Pinned comment" };
    case "area":
      return { icon: SquareDashedIcon, label: "Comment on an area" };
    case undefined:
      return null;
  }
}

/**
 * Navigate to the diff a comment is anchored to, or `null` when the comment
 * has no linked snapshot. The diff may not be in the current list (filtered
 * out, or not yet loaded), in which case the callback leaves the view
 * untouched.
 */
export function useGoToCommentDiff(input: {
  commentId: string;
  screenshotDiff: ScreenshotDiff | null;
  anchor: CommentAnchor | null;
}): (() => void) | null {
  const { commentId, screenshotDiff, anchor } = input;
  const { allDiffs, setActiveDiff } = useBuildDiffState();
  const setCommentsVisible = useSetAtom(commentsVisibleAtom);
  const requestOpenComment = useSetAtom(requestedScreenshotCommentIdAtom);
  const isOnImage = getImageAnchor(anchor) !== null;

  if (!screenshotDiff) {
    return null;
  }

  return () => {
    const diff = allDiffs.find(
      (candidate) => candidate.id === screenshotDiff.id,
    );
    if (!diff) {
      return;
    }
    setActiveDiff(diff, true);
    // A comment on a point or an area lives as a marker on the image: reveal
    // comments and ask the screenshot layer to open this one's thread once its
    // diff is shown. (Line-anchored comments render inline on the diff, so
    // navigating there already surfaces them.)
    if (isOnImage) {
      setCommentsVisible(true);
      requestOpenComment(commentId);
    }
  };
}

/** A quote of the screenshot a thread is about, as its card's header. */
export function CommentScreenshotReference(props: {
  screenshotDiff: ScreenshotDiff;
  anchor: CommentAnchor | null;
}) {
  const { screenshotDiff, anchor } = props;
  const linesLabel = getLinesLabel(anchor);
  const imageMark = getImageAnchorMark(anchor);
  return (
    <>
      <ScreenshotDiffThumbnail
        screenshotDiff={screenshotDiff}
        className="size-6"
        iconClassName="size-4"
      />
      <span className="min-w-0 flex-1 truncate font-medium">
        {screenshotDiff.name}
      </span>
      {imageMark ? (
        <imageMark.icon
          className="size-3.5 shrink-0"
          aria-label={imageMark.label}
        />
      ) : null}
      {linesLabel ? (
        <span className="shrink-0 tabular-nums">{linesLabel}</span>
      ) : null}
    </>
  );
}

/**
 * Where on its snapshot a comment is, as the header of a thread listed next to
 * that snapshot.
 */
export function CommentAnchorReference(props: { anchor: CommentAnchor }) {
  const { anchor } = props;
  const imageMark = getImageAnchorMark(anchor);
  return imageMark ? (
    <>
      <imageMark.icon className="size-3.5 shrink-0" />
      <span className="font-medium">{imageMark.label}</span>
    </>
  ) : (
    <span className="font-medium tabular-nums">{getLinesLabel(anchor)}</span>
  );
}
