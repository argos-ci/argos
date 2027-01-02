import { assertNever } from "@argos/util/assertNever";
import { EraserIcon, Redo2Icon, ThumbsUpIcon, Undo2Icon } from "lucide-react";

import { toast } from "@/ui/Toaster";
import { formatCount } from "@/util/intl";

import { EvaluationStatus } from "./EvaluationStatus";

export type ReviewMarkToastProps = {
  move: "undo" | "redo";
  /** The marking that was taken back or applied again. */
  mark: EvaluationStatus;
  /** The snapshot's name, or how many snapshots the marking touched. */
  subject: string;
  /** Whether the move took a rejection back, leaving its note behind. */
  takesBackRejection: boolean;
};

function getMarkAction(mark: EvaluationStatus): string {
  switch (mark) {
    case EvaluationStatus.Accepted:
      return "accept";
    case EvaluationStatus.Rejected:
      return "reject";
    // Marking a diff pending is how the reviewer toggles a mark off.
    case EvaluationStatus.Pending:
      return "unmark";
    default:
      assertNever(mark);
  }
}

/**
 * Confirm an undo or a redo of a review mark, naming the marking and the
 * snapshot it touched: "Undo accept homepage.png".
 */
export function showReviewMarkToast(props: ReviewMarkToastProps) {
  const { move, mark, subject, takesBackRejection } = props;
  toast.message(
    <>
      {move === "undo" ? "Undo" : "Redo"}{" "}
      <span className="text-low font-normal">{getMarkAction(mark)}</span>{" "}
      <span className="wrap-anywhere">{subject}</span>
    </>,
    {
      // Walking back several marks updates one toast instead of stacking one
      // per keystroke.
      id: "review-mark-history",
      icon:
        move === "undo" ? (
          <Undo2Icon className="text-low size-4" />
        ) : (
          <Redo2Icon className="text-low size-4" />
        ),
      description: takesBackRejection
        ? "Any note you left explaining the rejection stays on the snapshot."
        : undefined,
    },
  );
}

type GroupMarkToastProps = {
  /** How many snapshots of the group were marked. */
  count: number;
  /** Whether they were approved, or their marks removed. */
  approved: boolean;
  onUndo: () => void;
};

/**
 * The toast of the last group that was marked. Each has an id of its own: one
 * shown again under the id of a toast that is closing closes with it.
 */
let groupMarkToastId: string | number | null = null;

/** Close the toast of the last group marked, whose Undo no longer applies. */
export function dismissGroupMarkToast() {
  if (groupMarkToastId !== null) {
    toast.dismiss(groupMarkToastId);
    groupMarkToastId = null;
  }
}

/**
 * Confirm that a whole group was marked at once, with a way back. The next
 * marking closes it.
 */
export function showGroupMarkToast(props: GroupMarkToastProps) {
  const { count, approved, onUndo } = props;
  dismissGroupMarkToast();
  groupMarkToastId = toast.message(
    approved
      ? `${formatCount(count, "snapshot")} approved`
      : `${formatCount(count, "mark")} removed`,
    {
      icon: approved ? (
        <ThumbsUpIcon className="text-success-low size-4" />
      ) : (
        <EraserIcon className="text-low size-4" />
      ),
      action: { label: "Undo", onClick: onUndo },
    },
  );
}
