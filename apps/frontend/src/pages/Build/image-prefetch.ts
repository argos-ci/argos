import { assertNever } from "@argos/util/assertNever";

import {
  ATTENTION_STATUSES,
  getDiffStatusGroup,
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
export function getDiffsToPrefetch<T extends PrefetchDiff>(
  diffs: readonly T[],
  options: {
    /** Null on the build overview, where the review starts at the top. */
    activeDiff: T | null;
    reviewStatuses: Readonly<Record<string, EvaluationStatus>>;
    isSubsetBuild: boolean;
    checkIsStackCollapsed: (group: string) => boolean;
    limit: number;
  },
): T[] {
  const { activeDiff, checkIsStackCollapsed, limit } = options;
  const entries = diffs.map((diff, index) => ({
    diff,
    hidden: Boolean(
      diff.group &&
      checkIsStackCollapsed(diff.group) &&
      diffs[index - 1]?.group === diff.group,
    ),
  }));
  const activeIndex = activeDiff ? diffs.indexOf(activeDiff) : -1;
  return [
    ...entries.slice(activeIndex + 1),
    ...entries.slice(0, Math.max(activeIndex, 0)),
  ]
    .filter((entry) => !entry.hidden && checkIsToReview(entry.diff, options))
    .slice(0, limit)
    .map((entry) => entry.diff);
}

/**
 * Whether the diff is listed under a status that asks for the reviewer's
 * attention and has not been marked yet.
 */
function checkIsToReview(
  diff: PrefetchDiff,
  context: {
    reviewStatuses: Readonly<Record<string, EvaluationStatus>>;
    isSubsetBuild: boolean;
  },
): boolean {
  const reviewStatus = context.reviewStatuses[diff.id];
  if (reviewStatus && reviewStatus !== EvaluationStatus.Pending) {
    return false;
  }
  const group = getDiffStatusGroup(diff.status, context);
  return ATTENTION_STATUSES.some((status) => status === group);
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

/**
 * The images of the diffs to prefetch, in order, each once: diffs of the same
 * page share a baseline.
 */
export function getImagesToPrefetch(
  diffs: readonly PrefetchDiff[],
): DiffImage[] {
  const seen = new Set<string>();
  return diffs.flatMap(getDiffImages).filter((image) => {
    const key = `${image.type} ${image.url}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
