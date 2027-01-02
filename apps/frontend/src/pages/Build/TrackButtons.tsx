import { memo } from "react";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";

import { useBuildHotkey } from "@/containers/Build/BuildHotkeys";
import { ToolbarButton } from "@/containers/Build/toolbar/ToolbarButton";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { ProjectPermission } from "@/gql/graphql";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { useEventCallback } from "@/ui/useEventCallback";

import { Diff, useBuildDiffState } from "./BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildDiffStatusState,
} from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import { useRejectCommentInvite } from "./RejectCommentDialog";

/**
 * Marks a diff (or its whole collapsed group) with a verdict, or clears the
 * mark when it already has that one. Shared with the phone dock, which draws
 * its own buttons. The toggle returns the status it set, or `null` when a
 * previous mark is still being acknowledged and the press is dropped.
 */
export function useEvaluationToggle(props: {
  diffId: string;
  diffGroup: string | null;
  target: EvaluationStatus;
}) {
  const { diffId, diffGroup, target } = props;
  const [checkIsPending, acknowledge, planDeferredAck] =
    useAcknowledgeMarkedDiff();
  const promptRejectComment = useRejectCommentInvite();
  const { diffs, isStackCollapsed } = useBuildDiffState();
  const [status, setStatus] = useBuildDiffStatusState({
    diffId,
    diffGroup,
  });
  const toggle = useEventCallback((): EvaluationStatus | null => {
    if (checkIsPending()) {
      return null;
    }
    const nextStatus =
      status === EvaluationStatus.Pending ? target : EvaluationStatus.Pending;
    setStatus(nextStatus);
    if (nextStatus !== EvaluationStatus.Pending) {
      // On a fresh rejection with no note yet, invite the reviewer to explain
      // why. A whole-group rejection anchors the note to the group's first
      // snapshot. When the dialog opens we hand it a deferred advance (captured
      // before the rejection re-sorts the list) so it runs once the reviewer
      // submits or skips the note; otherwise proceed as normal.
      if (target === EvaluationStatus.Rejected) {
        const rejectDiffId = isStackCollapsed(diffGroup)
          ? (diffs.find((diff) => diff.group === diffGroup)?.id ?? diffId)
          : diffId;
        const proceed = planDeferredAck();
        if (promptRejectComment?.(rejectDiffId, proceed)) {
          return nextStatus;
        }
      }
      acknowledge();
    }
    return nextStatus;
  });
  const isActive = status === target;
  return [isActive, toggle] as const;
}

function AcceptButton(props: {
  screenshotDiffId: string;
  diffGroup: string | null;
  disabled: boolean;
}) {
  const [isActive, toggle] = useEvaluationToggle({
    diffId: props.screenshotDiffId,
    diffGroup: props.diffGroup,
    target: EvaluationStatus.Accepted,
  });
  const hotkey = useBuildHotkey("acceptDiff", toggle, {
    preventDefault: true,
    enabled: !props.disabled,
  });
  return (
    <HotkeyTooltip
      description={isActive ? "Remove mark" : hotkey.description}
      keys={hotkey.displayKeys}
      disabled={props.disabled}
    >
      <ToolbarButton
        variant={isActive ? "success" : undefined}
        iconOnly
        aria-label="Accept"
        aria-pressed={isActive}
        onClick={toggle}
        disabled={props.disabled}
      >
        <ThumbsUpIcon />
      </ToolbarButton>
    </HotkeyTooltip>
  );
}

function RejectButton(props: {
  screenshotDiffId: string;
  diffGroup: string | null;
  disabled: boolean;
}) {
  const [isActive, toggle] = useEvaluationToggle({
    diffId: props.screenshotDiffId,
    diffGroup: props.diffGroup,
    target: EvaluationStatus.Rejected,
  });
  const hotkey = useBuildHotkey("rejectDiff", toggle, {
    preventDefault: true,
    enabled: !props.disabled,
  });
  return (
    <HotkeyTooltip
      description={isActive ? "Remove mark" : hotkey.description}
      keys={hotkey.displayKeys}
      disabled={props.disabled}
    >
      <ToolbarButton
        variant={isActive ? "danger" : undefined}
        iconOnly
        aria-label="Reject"
        aria-pressed={isActive}
        onClick={toggle}
        disabled={props.disabled}
      >
        <ThumbsDownIcon />
      </ToolbarButton>
    </HotkeyTooltip>
  );
}

export const TrackButtons = memo(function TrackButtons(props: {
  diff: Diff;
  disabled: boolean;
}) {
  const canReview = useProjectPermission(ProjectPermission.Review);
  if (!canReview) {
    return null;
  }
  return (
    <>
      <RejectButton
        screenshotDiffId={props.diff.id}
        diffGroup={props.diff.group ?? null}
        disabled={props.disabled}
      />
      <AcceptButton
        screenshotDiffId={props.diff.id}
        diffGroup={props.diff.group ?? null}
        disabled={props.disabled}
      />
    </>
  );
});
