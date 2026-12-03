import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";

import { ScreenshotDiffStatus } from "@/gql/graphql";
import { checkIsImageContentType } from "@/util/content-type";

export type ViewMode = "split" | "baseline" | "changes" | "onion" | "swipe";

/** View modes blending baseline and changes into a single pane. */
export type BlendViewMode = Extract<ViewMode, "onion" | "swipe">;

export const buildViewModeAtom = atomWithStorage<ViewMode>(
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
