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
        <div className="bg-app border-thin pointer-events-auto flex items-center gap-1.5 rounded-full px-2 py-1.5 shadow-xs">
          <OverlayToggle disabled={!checkDiffHasChangesOverlay(diff)} />
          <LayoutShiftToggle disabled={!checkDiffHasLayoutShift(diff)} />
          <ChangesNavigation />
          {showCommentTool && (
            <>
              <Separator
                orientation="vertical"
                className="w-thin mx-0.5 -my-1.5 h-11"
              />
              {/* Point comments are placed on the changes image, so the tool
                  needs one to click. */}
              <CommentToolToggle disabled={!checkCanCommentOnDiff(diff)} />
            </>
          )}
          {showVerdict && (
            <>
              <Separator
                orientation="vertical"
                className="w-thin mx-0.5 -my-1.5 h-11"
              />
              <ScreenshotIgnoreButton diff={diff} />
              <TrackButtons diff={diff} disabled={!canBeReviewed} />
            </>
          )}
        </div>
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
