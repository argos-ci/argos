import { use } from "react";
import { invariant } from "@argos/util/invariant";

import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { ProjectPermission, ScreenshotDiffStatus } from "@/gql/graphql";
import { useProjectParams } from "@/pages/Project/ProjectParams";
import { checkIsImageContentType } from "@/util/content-type";

import type { BuildDiffDetailDocument } from "./BuildDiffDetail";
import { checkDiffCanBeBlended, getDiffSoleSide } from "./BuildViewMode";
import { ChangesOverlayControls } from "./ChangesOverlay";
import { CommentsEnabledContext } from "./CommentsContext";
import { checkDiffHasLayoutShift } from "./layoutShift";
import { CommentToolToggle } from "./toolbar/CommentToolToggle";
import { DisplayButton } from "./toolbar/DisplayButton";
import { ViewMenu } from "./toolbar/ViewMenu";

interface BuildDiffDetailToolbarProps {
  diff: BuildDiffDetailDocument;
  /** Whether the diff can be read as its ARIA snapshot. */
  aria?: boolean;
  /**
   * Whether the controls that act on the snapshot itself belong in this bar —
   * reading its mask, walking its changes, commenting on it. The build page
   * renders them in the actions bar under the snapshot instead, where what
   * they act on is; this bar keeps how the pane is laid out.
   */
  snapshotControls?: boolean;
  children?: React.ReactNode;
}

/** Whether the diff has a mask. */
export function checkDiffHasChangesOverlay(
  diff: BuildDiffDetailDocument,
): boolean {
  return (
    diff.status === ScreenshotDiffStatus.Changed ||
    diff.status === ScreenshotDiffStatus.Ignored
  );
}

/** Whether point comments can be placed on this diff's changes image. */
export function checkCanCommentOnDiff(diff: BuildDiffDetailDocument): boolean {
  switch (diff.status) {
    case ScreenshotDiffStatus.Changed:
    case ScreenshotDiffStatus.Ignored:
      return checkIsImageContentType(diff.contentType ?? "");
    case ScreenshotDiffStatus.Added:
      return checkIsImageContentType(diff.compareScreenshot?.contentType ?? "");
    default:
      return false;
  }
}

/**
 * Whether line comments can be placed on this diff's textual changes. Mirrors
 * the condition under which the text diff (and its `DiffCommentLayer`) renders.
 */
function checkCanCommentOnTextDiff(diff: BuildDiffDetailDocument): boolean {
  switch (diff.status) {
    case ScreenshotDiffStatus.Changed:
    case ScreenshotDiffStatus.Ignored:
      return !checkIsImageContentType(
        diff.compareScreenshot?.contentType ?? "",
      );
    default:
      return false;
  }
}

export function BuildDiffDetailToolbar(props: BuildDiffDetailToolbarProps) {
  const { diff, children, aria, snapshotControls = true } = props;
  const showOverlayControls = checkDiffHasChangesOverlay(diff);

  const params = useProjectParams();
  invariant(params, "can't be used outside of a project route");

  const commentsEnabled = use(CommentsEnabledContext);
  const canReview = useProjectPermission(ProjectPermission.Review);
  const canComment = commentsEnabled && canReview;
  // The hand/comment tool switch only makes sense on image diffs (point
  // comments). Text diffs use the gutter "+" instead.
  const showCommentTool = canComment && checkCanCommentOnDiff(diff);
  // The show/hide setting applies whenever comments can exist on the diff,
  // whether image (point) or text (line) comments.
  const showComments =
    showCommentTool || (canComment && checkCanCommentOnTextDiff(diff));

  return (
    <div className="flex shrink-0 items-center gap-3">
      <div className="flex items-center gap-1.5">
        <ViewMenu
          blendEnabled={checkDiffCanBeBlended(diff)}
          soleSide={getDiffSoleSide(diff.status)}
        />
        <DisplayButton
          aria={aria}
          comments={showComments}
          overlay={showOverlayControls}
        />
      </div>
      {snapshotControls && showOverlayControls ? (
        <div className="flex items-center gap-1.5">
          <ChangesOverlayControls layoutShift={checkDiffHasLayoutShift(diff)} />
        </div>
      ) : null}
      {snapshotControls && showCommentTool ? <CommentToolToggle /> : null}
      <div className="flex items-center gap-1.5 empty:hidden">{children}</div>
    </div>
  );
}
