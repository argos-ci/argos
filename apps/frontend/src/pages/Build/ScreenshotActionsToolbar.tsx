import { memo, use } from "react";

import {
  checkCanCommentOnDiff,
  checkDiffHasChangesOverlay,
} from "@/containers/Build/BuildDiffDetailToolbar";
import { ChangesNavigation } from "@/containers/Build/ChangesOverlay";
import { CommentsEnabledContext } from "@/containers/Build/CommentsContext";
import { checkDiffHasLayoutShift } from "@/containers/Build/layoutShift";
import { CommentToolToggle } from "@/containers/Build/toolbar/CommentToolToggle";
import { IgnoreButton } from "@/containers/Build/toolbar/IgnoreButton";
import {
  LayoutShiftToggle,
  OverlayToggle,
} from "@/containers/Build/toolbar/OverlayToggle";
import {
  FramedToolbar,
  ToolbarButtonGroup,
} from "@/containers/Build/toolbar/ToolbarButton";
import { useProjectIgnoreEnabled } from "@/containers/Project/IgnoreContext";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { BuildType, ProjectPermission } from "@/gql/graphql";
import { Separator } from "@/ui/Separator";
import { useEventCallback } from "@/ui/useEventCallback";

import { checkDiffCanBeReviewed, type Diff } from "./BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildDiffStatusState,
} from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import { TrackButtons } from "./TrackButtons";

/**
 * Everything a reviewer does *to the snapshot in front of them*, as a floating
 * bar under it: first read the change — show the mask, circle the changed
 * areas, step through them — then annotate it, then rule on it: ignore, reject,
 * approve.
 *
 * The line is what the control acts on, not what kind of control it is. These
 * land on the image and get pressed again on every snapshot, so they sit next
 * to it. What is about the pane rather than the picture — the view mode, the
 * fit, the overlay's colour, comment visibility — stays in the top bar.
 *
 * It floats over the bottom of the pane instead of following the snapshot: a
 * full-page capture is several thousand pixels tall, and an action bar that
 * scrolls away is one the reviewer has to go looking for.
 *
 * A control the snapshot has no use for is disabled, never removed. The bar is
 * centred, so a button less would slide all the others, and a reviewer
 * approving one snapshot after the next would have to chase the verdict.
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
    const showCommentTool = commentsEnabled && canReview;
    // The ignore button shows whenever the feature does, the verdict buttons
    // whenever the viewer can review — same as when they lived in the top bar.
    const showVerdict = canReview || ignoreEnabled;

    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
        {/* Left to right, the order a snapshot is dealt with: see the change,
            walk through it, annotate it, then rule on it. The verdict is last,
            at the end the eye arrives at and under "Submit review". */}
        <FramedToolbar className="pointer-events-auto">
          <ToolbarButtonGroup>
            <OverlayToggle disabled={!checkDiffHasChangesOverlay(diff)} />
            <LayoutShiftToggle disabled={!checkDiffHasLayoutShift(diff)} />
            <ChangesNavigation />
          </ToolbarButtonGroup>
          {showCommentTool && (
            // Point comments are placed on the changes image, so the tool needs
            // one to click.
            <CommentToolToggle disabled={!checkCanCommentOnDiff(diff)} />
          )}
          {showVerdict && (
            <>
              {/* The one line in the bar: before it, the snapshot is read and
                  annotated, after it, it is ruled on. */}
              <Separator orientation="vertical" className="w-thin h-5" />
              <ToolbarButtonGroup>
                <ScreenshotIgnoreButton diff={diff} />
                <TrackButtons diff={diff} disabled={!canBeReviewed} />
              </ToolbarButtonGroup>
            </>
          )}
        </FramedToolbar>
      </div>
    );
  },
);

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
