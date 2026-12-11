import { useCallback } from "react";

import { alignRect, alignY, unalignY, type AlignedRows } from "./alignedRows";
import { useScaleContext } from "./ScaleContext";
import { useZoomTransform, type PaneSize } from "./Zoomer";

export type NormalizedPoint = { x: number; y: number };
/** A rectangle in normalized coordinates, `x`/`y` being its top-left corner. */
export type NormalizedRect = NormalizedPoint & {
  width: number;
  height: number;
};
export type ScreenPoint = { left: number; top: number };
export type ScreenRect = ScreenPoint & { width: number; height: number };

/**
 * Maps between an image's normalized coordinates (0–1 of its width/height) and
 * pixel positions within the pane's content box. It accounts for the image being
 * horizontally centered and top-aligned, scaled by `imgScale`, then moved by the
 * live pan/zoom transform — the same `imgToWorkspace` math that places the change
 * highlights (see `RectHighlights`).
 *
 * Shared by a build's screenshot comments and an uploaded media's, because a
 * normalized anchor means the same thing on both and neither can position by CSS
 * percentage once the image can be panned and zoomed.
 */
export function useImageProjection(params: {
  paneSize: PaneSize | null;
  imgSize: { width: number; height: number };
  /**
   * How the image sits in the pane before any pan/zoom: the build's snapshots
   * are top-aligned, the media share page centers its image. Must match the
   * CSS, or every projected point drifts by the alignment offset.
   */
  verticalAlign?: "top" | "center";
  /**
   * Where the image's rows are drawn when it is cut to line up with another,
   * top-aligned. Normalized coordinates stay those of the image as captured.
   */
  rows?: AlignedRows | undefined;
}) {
  const { paneSize, imgSize, verticalAlign = "top", rows } = params;
  const transform = useZoomTransform();
  const [imgScale] = useScaleContext();

  const getOffsets = useCallback(
    (): { x: number; y: number } => ({
      x: paneSize ? (paneSize.width - imgSize.width * imgScale) / 2 : 0,
      y:
        paneSize && verticalAlign === "center"
          ? Math.max(0, (paneSize.height - imgSize.height * imgScale) / 2)
          : 0,
    }),
    [paneSize, imgSize.width, imgSize.height, imgScale, verticalAlign],
  );

  /** From the pixels of the image as laid out, cut or not, to the pane. */
  const layoutToScreen = useCallback(
    (x: number, y: number): ScreenPoint => {
      const offsets = getOffsets();
      const workspaceX = x * imgScale + offsets.x;
      const workspaceY = y * imgScale + offsets.y;
      return {
        left: workspaceX * transform.scale + transform.x,
        top: workspaceY * transform.scale + transform.y,
      };
    },
    [getOffsets, imgScale, transform],
  );

  const toScreen = useCallback(
    (point: NormalizedPoint): ScreenPoint => {
      const y = point.y * imgSize.height;
      return layoutToScreen(
        point.x * imgSize.width,
        rows ? alignY(rows, y) : y,
      );
    },
    [layoutToScreen, imgSize.width, imgSize.height, rows],
  );

  const toNormalized = useCallback(
    (paneX: number, paneY: number): NormalizedPoint | null => {
      if (!paneSize || !imgScale) {
        return null;
      }
      const offsets = getOffsets();
      const workspaceX = (paneX - transform.x) / transform.scale;
      const workspaceY = (paneY - transform.y) / transform.scale;
      const y = (workspaceY - offsets.y) / imgScale;
      return {
        x: (workspaceX - offsets.x) / (imgSize.width * imgScale),
        y: (rows ? unalignY(rows, y) : y) / imgSize.height,
      };
    },
    [
      paneSize,
      getOffsets,
      imgSize.width,
      imgSize.height,
      imgScale,
      transform,
      rows,
    ],
  );

  const toScreenRect = useCallback(
    (rect: NormalizedRect): ScreenRect => {
      const span = {
        y: rect.y * imgSize.height,
        height: rect.height * imgSize.height,
      };
      const { y, height } = rows ? alignRect(rows, span) : span;
      const start = layoutToScreen(rect.x * imgSize.width, y);
      const end = layoutToScreen(
        (rect.x + rect.width) * imgSize.width,
        y + height,
      );
      return {
        left: start.left,
        top: start.top,
        width: end.left - start.left,
        height: end.top - start.top,
      };
    },
    [layoutToScreen, imgSize.width, imgSize.height, rows],
  );

  return {
    toScreen,
    toScreenRect,
    toNormalized,
    ready: Boolean(paneSize && imgScale),
  };
}

/** Whether a normalized point falls within the image bounds. */
export function isPointInImage(point: NormalizedPoint): boolean {
  return point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
}

/**
 * The scale a contain-fitted image is rendered at — what `ScaleContext` carries,
 * and what makes the projection above agree with the pixels on screen.
 *
 * The smaller of the two axis ratios, which is what `object-contain` itself
 * picks: whichever axis runs out first is the one the image is fitted to. Taking
 * the axis the image's *orientation* suggests instead reads the wrong number
 * whenever the box it sits in doesn't share the image's ratio — and then every
 * projected point is off by that factor.
 *
 * Null when there is nothing to scale yet (or ever): an image that failed to
 * load reports zero natural size, and dividing by it yields an `Infinity` that
 * looks like a valid scale and turns every projection into `NaN`. An image
 * whose size is known (`size`, its `width` and `height` attributes) is laid out
 * before it loads, and measured then.
 */
export function getImageScale(
  element: HTMLImageElement,
  size?: { width: number; height: number } | null,
): number | null {
  const { width, height } = size ?? {
    width: element.naturalWidth,
    height: element.naturalHeight,
  };
  if (!width || !height) {
    return null;
  }
  return Math.min(element.width / width, element.height / height);
}
