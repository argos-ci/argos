import { memo, useMemo } from "react";

import { Badge } from "@/ui/Badge";

import { getBlankRows, type AlignedRows } from "./alignedRows";
import { useImageProjection } from "./projection";
import { useScaleContext } from "./ScaleContext";
import { useZoomTransform, type PaneSize } from "./Zoomer";

type Size = { width: number; height: number };

/**
 * The aligned view of a diff, in the pixels of its screenshots: a box as
 * large as the view, scaled down to the size the pane lays it out at. Inside,
 * every run of rows and every blank sits at whole pixels.
 *
 * Laid out at the pane's scale instead, each box would be snapped to the
 * layout's own pixels, a fraction of a row, which zooming in turns into
 * several pixels: the two screenshots would no longer line up, which is the
 * point of the view. The same goes for clipping a screenshot to a run
 * (`overflow`, `clip-path`), hence {@link getAlignedRunBox}.
 */
export function AlignedLayer(props: {
  /** The size of the aligned view. */
  layoutSize: Size;
  children: React.ReactNode;
}) {
  const { layoutSize, children } = props;
  const [imgScale] = useScaleContext();
  return (
    <div
      className="absolute top-0 left-0 origin-top-left"
      style={{ ...layoutSize, transform: `scale(${imgScale})` }}
    >
      {children}
    </div>
  );
}

/**
 * Where to draw a run of an image's rows in an {@link AlignedLayer}, and
 * which part of the image to show there: a box as tall as the run, that the
 * image fills in width and is slid up in until the run's first row is at the
 * top. `position` is that slide as CSS reads it, for `object-position` (with
 * `object-fit: cover`) or `mask-position` (with a `100% auto` size).
 */
export function getAlignedRunBox(
  run: AlignedRows[number],
  /** Rows of the image. */
  sourceHeight: number,
): { top: number; height: number; position: string } {
  const hiddenRows = sourceHeight - run.height;
  const slide = hiddenRows > 0 ? run.sourceY / hiddenRows : 0;
  return { top: run.y, height: run.height, position: `0 ${slide * 100}%` };
}

/** Pixels between two lines of the hatching, on screen. */
const HATCH_STEP = 8;

/**
 * The rows a screenshot is left blank for, hatched: the blank is not part of
 * the capture, and must not read as an empty area of the page. Drawn in an
 * {@link AlignedLayer}, so that it meets the rows around it at any zoom, with
 * lines sized against the zoom to stay as thin and as spaced on screen.
 */
export function AlignedBlanks(props: {
  /** The rows of the screenshot in the pane. */
  rows: AlignedRows;
  /** The size of the aligned view. */
  layoutSize: Size;
}) {
  const { rows, layoutSize } = props;
  const [imgScale] = useScaleContext();
  const transform = useZoomTransform();
  const pixel = 1 / (imgScale * transform.scale);
  return getBlankRows(rows, layoutSize.height).map((blank) => (
    <div
      key={blank.y}
      className="absolute left-0"
      style={{
        top: blank.y,
        width: layoutSize.width,
        height: blank.height,
        backgroundImage: `repeating-linear-gradient(-45deg, var(--border-color-default) 0 ${pixel}px, transparent ${pixel}px ${HATCH_STEP * pixel}px)`,
      }}
    />
  ));
}

/** Under this height on screen, a blank has no room for its label. */
const MIN_LABEL_HEIGHT = 24;

/**
 * What each blank of a screenshot stands for: the rows the other screenshot
 * has there. Positioned in the pane's screen space like the moves, so the
 * label keeps its size at any zoom.
 */
export const AlignedBlankLabels = memo(function AlignedBlankLabels(props: {
  /** The rows of the screenshot in the pane. */
  rows: AlignedRows;
  /** What the other screenshot's rows are to this one. */
  change: "added" | "removed";
  paneSize: PaneSize | null;
  /** The size of the aligned view. */
  layoutSize: Size;
}) {
  const { rows, change, paneSize, layoutSize } = props;
  const { toScreenRect, ready } = useImageProjection({
    paneSize,
    imgSize: layoutSize,
  });
  const blanks = useMemo(
    () => getBlankRows(rows, layoutSize.height),
    [rows, layoutSize.height],
  );
  if (!ready) {
    return null;
  }
  return blanks.map((blank) => {
    const rect = toScreenRect({
      x: 0,
      y: blank.y / layoutSize.height,
      width: 1,
      height: blank.height / layoutSize.height,
    });
    const label = `${blank.height} px ${change}`;
    return (
      <div
        key={blank.y}
        role="img"
        aria-label={label}
        className="absolute flex items-center justify-center"
        style={rect}
      >
        {rect.height >= MIN_LABEL_HEIGHT && (
          <Badge className="whitespace-nowrap shadow-xs">{label}</Badge>
        )}
      </div>
    );
  });
});
