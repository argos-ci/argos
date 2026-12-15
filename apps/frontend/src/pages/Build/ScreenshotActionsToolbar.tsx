import { memo, use } from "react";
import clsx from "clsx";

import {
  checkCanCommentOnDiff,
  checkDiffHasChangesOverlay,
} from "@/containers/Build/BuildDiffDetailToolbar";
import { ChangesOverlayControls } from "@/containers/Build/ChangesOverlay";
import { CommentsEnabledContext } from "@/containers/Build/CommentsContext";
import { checkDiffHasLayoutShift } from "@/containers/Build/layoutShift";
import { CommentToolToggle } from "@/containers/Build/toolbar/CommentToolToggle";
import { IgnoreButton } from "@/containers/Build/toolbar/IgnoreButton";
import { useProjectIgnoreEnabled } from "@/containers/Project/IgnoreContext";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { BuildType, ProjectPermission } from "@/gql/graphql";
import { Separator } from "@/ui/Separator";
import { useToasterBottomOffset } from "@/ui/Toaster";
import { useEventCallback } from "@/ui/useEventCallback";

import { checkDiffCanBeReviewed, type Diff } from "./BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildDiffStatusState,
} from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import { TrackButtons } from "./TrackButtons";

/**
 * Everything a reviewer does *to the snapshot in front of them*, floating under
 * it: first read the change — show the mask, circle the changed areas, step
 * through them — then annotate it, then rule on it: ignore, reject, approve.
 *
 * The line is what the control acts on, not what kind of control it is. These
 * land on the image and get pressed again on every snapshot, so they sit next
 * to it. What is about the pane rather than the picture — the view mode, the
 * fit, the overlay's colour, comment visibility — stays in the top bar.
 *
 * It floats over the bottom of the pane instead of following the snapshot: a
 * full-page capture is several thousand pixels tall, and an action bar that
 * scrolls away is one the reviewer has to go looking for.
 */
export const ScreenshotActionsToolbar = memo(
  function ScreenshotActionsToolbar(props: {
    diff: Diff;
    buildType: BuildType | null;
    isSubsetBuild: boolean;
  }) {
    const { diff, buildType, isSubsetBuild } = props;
    const canBeReviewed =
      buildType !== BuildType.Reference &&
      checkDiffCanBeReviewed(diff.status, { isSubsetBuild });

    const commentsEnabled = use(CommentsEnabledContext);
    const canReview = useProjectPermission(ProjectPermission.Review);
    const ignoreEnabled = useProjectIgnoreEnabled();
    const showOverlayControls = checkDiffHasChangesOverlay(diff);
    // Point comments are placed on the changes image, so the tool only makes
    // sense where there is one to click.
    const showCommentTool =
      commentsEnabled && canReview && checkCanCommentOnDiff(diff);
    // The ignore button shows whenever the feature does, the verdict buttons
    // whenever the viewer can review — same as when they lived in the top bar.
    const showVerdict = canReview || ignoreEnabled;

    if (!showOverlayControls && !showCommentTool && !showVerdict) {
      return null;
    }

    return (
      // The tools come and go with the snapshot (no mask on an added one, a
      // layout shift toggle only when something moved), so a bar centred
      // around all of them would slide the verdict on every snapshot. Pinned
      // to the corner instead, it stays under the pointer: approve, the next
      // snapshot opens, approve again. The empty first column mirrors the
      // last, keeping the tools centred until the pane is too narrow for both.
      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        {(showOverlayControls || showCommentTool) && (
          // Left to right, the order a snapshot is dealt with: see the
          // change, walk through it, annotate it.
          <FloatingBar className="col-start-2">
            {showOverlayControls && (
              <ChangesOverlayControls
                settings={false}
                layoutShift={checkDiffHasLayoutShift(diff)}
              />
            )}
            {showOverlayControls && showCommentTool && (
              <Separator
                orientation="vertical"
                className="w-thin mx-0.5 -my-1.5 h-11"
              />
            )}
            {showCommentTool && <CommentToolToggle />}
          </FloatingBar>
        )}
        {showVerdict && (
          <VerdictBar diff={diff} canBeReviewed={canBeReviewed} />
        )}
      </div>
    );
  },
);

function VerdictBar(props: { diff: Diff; canBeReviewed: boolean }) {
  const { diff, canBeReviewed } = props;
  // Toasts stack in the bottom-right corner, over this bar: "Change ignored"
  // would cover the next snapshot's verdict. Hold them above it (its 16px
  // inset and 45px height, plus a gap).
  useToasterBottomOffset(72);
  return (
    <FloatingBar className="col-start-3 justify-self-end">
      <ScreenshotIgnoreButton diff={diff} />
      <TrackButtons diff={diff} disabled={!canBeReviewed} />
    </FloatingBar>
  );
}

function FloatingBar(props: { className: string; children: React.ReactNode }) {
  return (
    <div
      className={clsx(
        "bg-app border-thin pointer-events-auto flex items-center gap-1.5 rounded-full px-2 py-1.5 shadow-xs",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}

export function ScreenshotIgnoreButton(props: {
  diff: Diff;
  renderTrigger?: React.ComponentProps<typeof IgnoreButton>["renderTrigger"];
}) {
  const { diff } = props;

  const [status, setStatus] = useBuildDiffStatusState({
    diffId: diff.id,
    diffGroup: diff.group ?? null,
  });
  const [checkIsPending, acknowledge] = useAcknowledgeMarkedDiff();

  const handleIgnoreChange = useEventCallback(() => {
    if (checkIsPending()) {
      return;
    }

    if (status === EvaluationStatus.Pending) {
      setStatus(EvaluationStatus.Accepted);
      acknowledge();
    }
  });

  return (
    <IgnoreButton
      diff={diff}
      onIgnoreChange={handleIgnoreChange}
      renderTrigger={props.renderTrigger}
    />
  );
}
