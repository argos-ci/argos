import { memo, useMemo } from "react";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";
import { useAtomValue } from "jotai/react";

import { Badge } from "@/ui/Badge";

import { getBlankRows, type AlignedRows } from "./alignedRows";
import { ChangesMask } from "./ChangesOverlay";
import {
  getAreasImageUrl,
  getLayoutShiftAlignment,
  getSidewaysMoves,
} from "./layoutShift";
import {
  layoutShiftToggleReachedAtom,
  layoutShiftVisibleAtom,
} from "./OverlayStyle";
import { useImageProjection } from "./projection";
import { useScaleContext } from "./ScaleContext";
import {
  ScreenshotPicture,
  useImageRendering,
  type ScreenshotPictureProps,
} from "./ScreenshotPicture";
import type { PaneSize } from "./Zoomer";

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
function getAlignedRunBox(
  run: AlignedRows[number],
  /** Rows of the image. */
  sourceHeight: number,
): { top: number; height: number; position: string } {
  const hiddenRows = sourceHeight - run.height;
  const slide = hiddenRows > 0 ? run.sourceY / hiddenRows : 0;
  return { top: run.y, height: run.height, position: `0 ${slide * 100}%` };
}

/** Under this height on screen, a blank has no room for its label. */
const MIN_LABEL_HEIGHT = 24;

/**
 * Rows a screenshot is left blank for, hatched: the blank is not part of the
 * capture, and must not read as an empty area of the page. Its label says
 * what it stands for, the rows the other screenshot has there.
 */
export function AlignedBlank(props: {
  /** Rows of the other screenshot the blank stands for. */
  rows: number;
  /** What those rows are to this screenshot. */
  change: "added" | "removed";
  /** Where the blank is on screen. */
  style: { left: number; top: number; width: number; height: number };
}) {
  const { rows, change, style } = props;
  const label = `${rows} px ${change}`;
  return (
    <div
      role="img"
      aria-label={label}
      className="absolute flex items-center justify-center bg-[repeating-linear-gradient(-45deg,var(--border-color-default)_0_1px,transparent_1px_8px)]"
      style={style}
    >
      {style.height >= MIN_LABEL_HEIGHT && (
        <Badge className="whitespace-nowrap shadow-xs">{label}</Badge>
      )}
    </div>
  );
}

/**
 * The blanks of a screenshot in the aligned view. Positioned in the pane's
 * screen space like the moves, so the hatching stays as thin and the label
 * keeps its size at any zoom.
 */
export const AlignedBlanks = memo(function AlignedBlanks(props: {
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
  return blanks.map((blank) => (
    <AlignedBlank
      key={blank.y}
      rows={blank.height}
      change={change}
      style={toScreenRect({
        x: 0,
        y: blank.y / layoutSize.height,
        width: 1,
        height: blank.height / layoutSize.height,
      })}
    />
  ));
});

/**
 * What the two panes of a diff with an alignment need to draw it, or null for
 * a diff without one, drawn as captured.
 *
 * With layout shifts turned off, the screenshots are drawn as captured, but
 * through the same elements as when lined up, rows that match the captures:
 * turning layout shifts on or off then moves them instead of drawing them
 * again, which flashed the pane.
 */
export function useAlignedView(
  diff: Parameters<typeof getLayoutShiftAlignment>[0] & {
    baseScreenshot?: ScreenshotSize | null;
    compareScreenshot?: ScreenshotSize | null;
  },
  dimensions: Size | undefined,
) {
  const visible = useAtomValue(layoutShiftVisibleAtom);
  const alignment = getLayoutShiftAlignment(diff);
  const { layoutShift } = diff;
  const baseHeight = getKnownHeight(diff.baseScreenshot);
  const headHeight = getKnownHeight(diff.compareScreenshot);
  return useMemo(() => {
    // A screenshot whose size was not stored cannot be cut into rows: the
    // diff is drawn as captured.
    if (
      !alignment ||
      !layoutShift ||
      !dimensions ||
      !baseHeight ||
      !headHeight
    ) {
      return null;
    }
    const layoutSize = visible
      ? { width: dimensions.width, height: alignment.height }
      : dimensions;
    return {
      lined: visible,
      layoutSize,
      // A transparent image, to give the pane the size of the view.
      sizerUrl: getAreasImageUrl([], layoutSize),
      maskUrl: alignment.maskUrl,
      ...(visible
        ? {
            rows: { base: alignment.base, head: alignment.head },
            moves: getSidewaysMoves(layoutShift.moves),
            // What a screenshot is left blank for is a change the mask of
            // the aligned view does not hold: the other one has rows it lacks.
            blanks: [alignment.base, alignment.head]
              .flatMap((rows) => getBlankRows(rows, alignment.height))
              .map((blank) => ({ ...blank, x: 0, width: dimensions.width })),
          }
        : {
            rows: {
              base: [{ sourceY: 0, y: 0, height: baseHeight }],
              head: [{ sourceY: 0, y: 0, height: headHeight }],
            },
            moves: layoutShift.moves,
            blanks: [],
          }),
    };
  }, [visible, alignment, layoutShift, dimensions, baseHeight, headHeight]);
}

export type AlignedView = NonNullable<ReturnType<typeof useAlignedView>>;

type ScreenshotSize = {
  width?: number | null | undefined;
  height?: number | null | undefined;
};

/** The height of a screenshot whose width and height are both known. */
function getKnownHeight(screenshot: ScreenshotSize | null | undefined) {
  return screenshot?.width && screenshot.height ? screenshot.height : null;
}

/**
 * The changes of a diff with an alignment, in an {@link AlignedLayer}. Lined
 * up, they are those of the rows as they are paired, plus the rows a
 * screenshot is left blank for, which the aligned mask does not hold. As
 * captured, the diff's own mask. Once the reviewer reaches for the layout
 * shift toggle, both stay mounted, so turning it shows one or the other
 * without loading it again.
 */
export function AlignedChangesMask(props: {
  view: AlignedView;
  /** The diff's own mask. */
  url: string;
  clipUrl: string | undefined;
  /** Cuts the texts whose words are marked out of the aligned mask. */
  linedClipUrl: string | undefined;
  style: Omit<React.CSSProperties, "opacity">;
  hidden: boolean;
}) {
  const { view, url, clipUrl, linedClipUrl, hidden } = props;
  const imageRendering = useImageRendering();
  const toggleReached = useAtomValue(layoutShiftToggleReachedAtom);
  const { blanks, layoutSize, lined } = view;
  const blanksUrl = useMemo(
    () => getAreasImageUrl(blanks, layoutSize),
    [blanks, layoutSize],
  );
  const style = { imageRendering, ...props.style };
  return (
    <>
      {(!lined || toggleReached) && (
        <ChangesMask
          url={url}
          clipUrls={[clipUrl]}
          className="absolute inset-0"
          style={style}
          hidden={hidden || lined}
        />
      )}
      {(lined || toggleReached) && (
        <>
          <ChangesMask
            url={view.maskUrl}
            clipUrls={[linedClipUrl]}
            className="absolute inset-0"
            style={style}
            hidden={hidden || !lined}
          />
          {/* Every pixel of these rows differs, so painted as the mask paints
              a change, they would hide the content the reviewer has to read. */}
          <ChangesMask
            url={blanksUrl}
            className="absolute inset-0"
            style={style}
            hidden={hidden || !lined}
            dim={0.3}
          />
        </>
      )}
    </>
  );
}

/**
 * A screenshot cut into the runs of rows the aligned view spaces out, in an
 * `AlignedLayer`.
 */
export function AlignedScreenshotPicture(
  props: Pick<ScreenshotPictureProps, "className" | "alt" | "style"> & {
    screenshot: {
      url: string;
      width?: number | null | undefined;
      height?: number | null | undefined;
    };
    rows: AlignedRows;
  },
) {
  const { screenshot, rows, className, style, alt } = props;
  const { url, width, height } = screenshot;
  invariant(
    width && height,
    "A screenshot of unknown size was aligned on a layout shift",
  );
  return rows.map((run, index) => {
    const box = getAlignedRunBox(run, height);
    return (
      <ScreenshotPicture
        key={run.y}
        // `max-w-none`: the image is as wide as its screenshot, which can be
        // wider than the view when the other one is narrower.
        className={clsx("absolute left-0 max-w-none", className)}
        // One screenshot, however many runs it is cut into.
        alt={index === 0 ? alt : ""}
        src={url}
        style={{
          ...style,
          top: box.top,
          width,
          height: box.height,
          objectFit: "cover",
          objectPosition: box.position,
        }}
      />
    );
  });
}
