import { useMemo } from "react";
import { invariant } from "@argos/util/invariant";

import { useEventCallback } from "@/ui/useEventCallback";

import {
  checkDiffCanBeReviewed,
  useBuildDiffState,
  type Diff,
  type DiffListGroup,
} from "./BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildReviewAPI,
  useGetDiffEvaluationStatus,
} from "./BuildReviewState";
import { EvaluationStatus } from "./EvaluationStatus";
import { showGroupMarkToast } from "./ReviewMarkToast";

/** How far the review of a group of the list went. */
export type GroupReview = {
  /** The diffs up for review, reviewed or not. */
  reviewable: Diff[];
  /** The ones still to review. */
  pending: Diff[];
  /** Whether all of them are approved. */
  approved: boolean;
};

/**
 * The review of each group of the list that has something to review, by name.
 * Empty on a reference build, which is not reviewed.
 */
export function useGroupReviews(): ReadonlyMap<string, GroupReview> {
  const { groups, isSubsetBuild } = useBuildDiffState();
  const getDiffStatus = useGetDiffEvaluationStatus();
  return useMemo(() => {
    const reviews = new Map<string, GroupReview>();
    if (!getDiffStatus) {
      return reviews;
    }
    for (const group of groups) {
      const reviewable = group.diffs.filter((diff) =>
        checkDiffCanBeReviewed(diff.status, { isSubsetBuild }),
      );
      if (reviewable.length > 0) {
        const checkHasStatus = (status: EvaluationStatus) => (diff: Diff) =>
          getDiffStatus(diff.id) === status;
        reviews.set(group.name, {
          reviewable,
          pending: reviewable.filter(checkHasStatus(EvaluationStatus.Pending)),
          approved: reviewable.every(checkHasStatus(EvaluationStatus.Accepted)),
        });
      }
    }
    return reviews;
  }, [groups, getDiffStatus, isSubsetBuild]);
}

/**
 * Whether a group can be approved at once. Listed by status, what was reviewed
 * moves to groups of its own, which have nothing left to approve.
 */
export function checkIsGroupApprovable(group: DiffListGroup): boolean {
  return (
    group.name !== EvaluationStatus.Accepted &&
    group.name !== EvaluationStatus.Rejected
  );
}

/**
 * Approves what is left to review in a group, or removes its marks once all of
 * it is approved. Only what the group lists is marked: a search or a filter
 * narrows it down.
 */
export function useToggleGroupApproval(
  reviews: ReadonlyMap<string, GroupReview>,
) {
  const api = useBuildReviewAPI();
  const { groups, activeDiff, setActiveDiff } = useBuildDiffState();
  const [checkIsPending, acknowledge] = useAcknowledgeMarkedDiff();

  // The groups above come last: one can be approved before they are reviewed.
  const getNextDiff = (group: DiffListGroup): Diff | null => {
    const index = groups.indexOf(group);
    for (const other of [
      ...groups.slice(index + 1),
      ...groups.slice(0, index),
    ]) {
      const diff = reviews.get(other.name)?.pending[0];
      if (diff) {
        return diff;
      }
    }
    return null;
  };

  return useEventCallback((group: DiffListGroup) => {
    const review = reviews.get(group.name);
    if (!review || !checkIsGroupApprovable(group) || checkIsPending()) {
      return;
    }
    invariant(api, "A group has a review on a build that is not reviewed");
    const { reviewable, pending, approved } = review;
    const marked = approved ? reviewable : pending;
    if (marked.length === 0) {
      return;
    }
    api.markDiffs(
      marked.map((diff) => diff.id),
      approved ? EvaluationStatus.Pending : EvaluationStatus.Accepted,
    );
    // A reviewer looking at something else stays on it.
    const nextDiff =
      !approved && activeDiff && group.diffs.includes(activeDiff)
        ? getNextDiff(group)
        : null;
    if (!approved) {
      acknowledge(nextDiff);
    }
    showGroupMarkToast({
      count: marked.length,
      approved: !approved,
      onUndo: () => {
        api.undo();
        if (activeDiff && nextDiff) {
          setActiveDiff(activeDiff, true);
        }
      },
    });
  });
}
