import { atom } from "jotai";

import { ScreenshotDiffStatus } from "@/gql/graphql";
import { checkIsImageContentType } from "@/util/content-type";

import { atomWithViewerPreference } from "./viewerPreference";

export type ViewMode = "split" | "baseline" | "changes" | "onion" | "swipe";

/**
 * What the two sides of the comparison are called. A build compares a baseline
 * against its changes; a media pair compares a "before" against an "after":
 * the same two things under different names.
 */
export type SideLabels = { baseline: string; changes: string };

export const BUILD_SIDE_LABELS: SideLabels = {
  baseline: "Baseline",
  changes: "Changes",
};

export function getViewModeLabel(
  viewMode: ViewMode,
  labels: SideLabels,
): string {
  switch (viewMode) {
    case "baseline":
      return labels.baseline;
    case "changes":
      return labels.changes;
    case "split":
      return "Side by side";
    case "onion":
      return "Onion skin";
    case "swipe":
      return "Swipe";
  }
}

/** View modes blending baseline and changes into a single pane. */
export type BlendViewMode = Extract<ViewMode, "onion" | "swipe">;

export const buildViewModeAtom = atomWithViewerPreference<ViewMode>(
  "preferences.diffViewMode",
  "split",
);

/** Opacity of the changes layer in onion skin view (0 = baseline, 1 = changes). */
export const onionOpacityAtom = atom(0.5);

/** Horizontal position of the swipe divider, as a fraction of the image width. */
export const swipePositionAtom = atom(0.5);

/**
 * Vertical position of the swipe handle along the divider, as a fraction of the
 * image height. Only moves the handle, so it can be slid out of the way of the
 * area being compared.
 */
export const swipeHandleYAtom = atom(0.5);

export function checkIsBlendViewMode(
  viewMode: ViewMode,
): viewMode is BlendViewMode {
  return viewMode === "onion" || viewMode === "swipe";
}

/**
 * The mode a comparison is actually shown in: a stored blend mode it cannot do
 * falls back to side by side. The viewer and the toggle both go through here,
 * so the button that reads as pressed is the view on screen.
 */
export function getEffectiveViewMode(
  viewMode: ViewMode,
  blendEnabled: boolean,
): ViewMode {
  return checkIsBlendViewMode(viewMode) && !blendEnabled ? "split" : viewMode;
}

/**
 * The mode a phone shows a comparison in: side by side halves a screen that is
 * already narrow, so it reads as the changes alone.
 */
export function getPhoneViewMode(viewMode: ViewMode): ViewMode {
  return viewMode === "split" ? "changes" : viewMode;
}

/**
 * Whether baseline and changes can be blended into a single pane (onion skin
 * or swipe view): requires both screenshots to be images.
 */
export function checkDiffCanBeBlended(diff: {
  status: ScreenshotDiffStatus;
  baseScreenshot?: { contentType?: string | null } | null | undefined;
  compareScreenshot?: { contentType?: string | null } | null | undefined;
}): boolean {
  switch (diff.status) {
    case ScreenshotDiffStatus.Changed:
    case ScreenshotDiffStatus.Ignored:
      return Boolean(
        diff.baseScreenshot &&
        diff.compareScreenshot &&
        checkIsImageContentType(diff.baseScreenshot.contentType ?? "") &&
        checkIsImageContentType(diff.compareScreenshot.contentType ?? ""),
      );
    default:
      return false;
  }
}

export type DiffSide = Extract<ViewMode, "baseline" | "changes">;

/**
 * The side holding the picture of a snapshot that has only one, null when it
 * has both. The other side is a card saying the picture is missing.
 */
export function getDiffSoleSide(status: ScreenshotDiffStatus): DiffSide | null {
  switch (status) {
    case ScreenshotDiffStatus.Added:
    case ScreenshotDiffStatus.Failure:
    case ScreenshotDiffStatus.RetryFailure:
    // The baseline side of an unchanged snapshot is a card saying so.
    case ScreenshotDiffStatus.Unchanged:
      return "changes";
    case ScreenshotDiffStatus.Removed:
      return "baseline";
    default:
      return null;
  }
}

/**
 * A side picked to be shown alone is a preference across snapshots: on one
 * with a single picture, that picture is shown whichever side was picked, and
 * the next snapshot with both gets the picked side back.
 */
export function getSoleSideViewMode(
  viewMode: ViewMode,
  soleSide: DiffSide | null,
): ViewMode {
  return soleSide && (viewMode === "baseline" || viewMode === "changes")
    ? soleSide
    : viewMode;
}

/** The mode a snapshot is shown in. */
export function getDiffViewMode(
  viewMode: ViewMode,
  diff: Parameters<typeof checkDiffCanBeBlended>[0],
  context: { isPhone: boolean },
): ViewMode {
  const effective = getEffectiveViewMode(viewMode, checkDiffCanBeBlended(diff));
  return getSoleSideViewMode(
    context.isPhone ? getPhoneViewMode(effective) : effective,
    getDiffSoleSide(diff.status),
  );
}
