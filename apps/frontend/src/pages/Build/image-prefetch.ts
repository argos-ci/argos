import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import {
  ATTENTION_STATUSES,
  getDiffListStatus,
} from "@/containers/Build/BuildDiffGroup";
import { ScreenshotDiffStatus } from "@/gql/graphql";
import { checkIsImageContentType } from "@/util/content-type";

import { EvaluationStatus } from "./EvaluationStatus";

type PrefetchScreenshot = { url: string; contentType: string };

export type PrefetchDiff = {
  id: string;
  status: ScreenshotDiffStatus;
  /** The stack of similar diffs it belongs to. */
  group?: string | null;
  url?: string | null;
  baseScreenshot?: PrefetchScreenshot | null;
  compareScreenshot?: PrefetchScreenshot | null;
};

/**
 * An image the diff detail view loads, by the way it loads it: a `screenshot`
 * is drawn at full size, a `mask` is painted as the changes overlay and read
 * by the changed-area detector.
 */
export type DiffImage = { type: "screenshot" | "mask"; url: string };

/**
 * The diffs the reviewer still has to look at, in the order they will: down
 * the list from the active diff, then back from the top for the ones it
 * passed. A stack collapsed in the list is walked past as its first diff.
 */
export function getDiffsToPrefetch(
  diffs: readonly PrefetchDiff[],
  options: {
    /** Null on the build overview, where the review starts at the top. */
    activeDiff: PrefetchDiff | null;
    reviewStatuses: Readonly<Record<string, EvaluationStatus>>;
    isSubsetBuild: boolean;
    checkIsStackCollapsed: (group: string) => boolean;
    limit: number;
  },
): PrefetchDiff[] {
  const { activeDiff, checkIsStackCollapsed, limit } = options;
  const activeIndex = activeDiff ? diffs.indexOf(activeDiff) : -1;
  const count = activeIndex === -1 ? diffs.length : diffs.length - 1;
  const result: PrefetchDiff[] = [];
  for (let step = 1; step <= count && result.length < limit; step++) {
    const index = (activeIndex + step) % diffs.length;
    const diff = diffs[index];
    invariant(diff, "The prefetch walk left the list of diffs");
    const hidden =
      diff.group &&
      checkIsStackCollapsed(diff.group) &&
      diffs[index - 1]?.group === diff.group;
    if (!hidden && checkIsToReview(diff, options)) {
      result.push(diff);
    }
  }
  return result;
}

/**
 * Whether the diff is listed under a status that asks for the reviewer's
 * attention. Failures count: the arrow keys stop on them, even though marking
 * a diff moves on past them.
 */
function checkIsToReview(
  diff: PrefetchDiff,
  context: {
    reviewStatuses: Readonly<Record<string, EvaluationStatus>>;
    isSubsetBuild: boolean;
  },
): boolean {
  const status = getDiffListStatus(
    diff,
    context.reviewStatuses[diff.id] ?? null,
    context,
  );
  return ATTENTION_STATUSES.some((attention) => attention === status);
}

/**
 * The images `BuildDiffDetail` loads to show the diff. Text snapshots are
 * fetched with `cache: "no-store"`, so there is nothing to warm.
 */
export function getDiffImages(diff: PrefetchDiff): DiffImage[] {
  switch (diff.status) {
    case ScreenshotDiffStatus.Changed:
    case ScreenshotDiffStatus.Ignored: {
      const { url, baseScreenshot, compareScreenshot } = diff;
      if (
        !url ||
        !compareScreenshot ||
        !checkIsImageContentType(compareScreenshot.contentType)
      ) {
        return [];
      }
      return [
        { type: "screenshot", url: compareScreenshot.url },
        ...(baseScreenshot
          ? [{ type: "screenshot" as const, url: baseScreenshot.url }]
          : []),
        // Drawn invisible under the mask: it is what sizes both panes.
        { type: "screenshot", url },
        { type: "mask", url },
      ];
    }
    case ScreenshotDiffStatus.Added:
    case ScreenshotDiffStatus.Failure:
    case ScreenshotDiffStatus.RetryFailure:
    case ScreenshotDiffStatus.Unchanged:
      return getScreenshotImages(diff.compareScreenshot);
    case ScreenshotDiffStatus.Removed:
      return getScreenshotImages(diff.baseScreenshot);
    case ScreenshotDiffStatus.Pending:
      return [];
    default:
      assertNever(diff.status);
  }
}

function getScreenshotImages(
  screenshot: PrefetchScreenshot | null | undefined,
): DiffImage[] {
  return screenshot && checkIsImageContentType(screenshot.contentType)
    ? [{ type: "screenshot", url: screenshot.url }]
    : [];
}
