import type {
  ScreenshotDiff,
  ScreenshotDiffLayoutShift,
} from "@/database/models";

export type Rect = { x: number; y: number; width: number; height: number };
type Segment = ScreenshotDiffLayoutShift["segments"][number];
type Move = Segment & { dx: number; baseX: number };

/**
 * Rows a move has to span to be drawn: iris's own floor for a shift. A block
 * cut to a sliver by the removed rows around it is still hidden from the mask,
 * but an outline that thin reads as noise.
 */
const MIN_MOVE_HEIGHT = 4;

type Interval = [start: number, end: number];

/**
 * iris cuts the mask into column strips. Segments, inserted and removed bands
 * of one strip all carry its `x` and `width`.
 */
function getStripKey(rect: { x: number; width: number }) {
  return `${rect.x}:${rect.width}`;
}

/** The rows `rects` cover in `strip`, as sorted, merged half-open intervals. */
function getStripRows(
  rects: Rect[],
  strip: { x: number; width: number },
): Interval[] {
  const key = getStripKey(strip);
  const sorted = rects
    .filter((rect) => getStripKey(rect) === key)
    .map((rect): Interval => [rect.y, rect.y + rect.height])
    .sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** `[start, end)` without the merged intervals `holes`. */
function subtract(start: number, end: number, holes: Interval[]): Interval[] {
  const pieces: Interval[] = [];
  let cursor = start;
  for (const [holeStart, holeEnd] of holes) {
    if (holeEnd <= cursor) {
      continue;
    }
    if (holeStart >= end) {
      break;
    }
    if (holeStart > cursor) {
      pieces.push([cursor, holeStart]);
    }
    cursor = Math.max(cursor, holeEnd);
  }
  if (cursor < end) {
    pieces.push([cursor, end]);
  }
  return pieces;
}

/**
 * The areas of the mask whose pixels differ only because content moved, to be
 * left out of it, for a shift iris did not report them for. In a strip that
 * holds a shift, a row can only differ where a block is now or where it was,
 * or in a band that is new (`inserted`) or gone (`removed`): the hidden rows
 * are the blocks' rows outside the bands.
 */
function getHiddenRectsFromBands(shift: ScreenshotDiffLayoutShift): Rect[] {
  const strips = new Map(
    shift.segments.map((segment) => [getStripKey(segment), segment]),
  );
  const blocks = shift.segments.flatMap((segment) => [
    { ...segment, y: segment.headY },
    { ...segment, y: segment.baseY },
  ]);
  const bands = [...shift.inserted, ...shift.removed];
  return [...strips.values()].flatMap((strip) => {
    const bandRows = getStripRows(bands, strip);
    return getStripRows(blocks, strip)
      .flatMap(([start, end]) => subtract(start, end, bandRows))
      .map(([start, end]) => ({
        x: strip.x,
        y: start,
        width: strip.width,
        height: end - start,
      }));
  });
}

/**
 * The parts of the moved blocks that are hidden from the mask, to be drawn
 * instead, top to bottom. Parts of a strip that follow one another and moved
 * by the same amount are one move, whatever lies between them: a page pushed
 * down as a whole comes in pieces a row apart, and one outline says it better
 * than eight. A block's rows that sit over removed rows of the base are real
 * changes and stay in the mask: they trim the ends of a move, and are inside
 * its outline when they fall between two of its parts. A block that only
 * sits over such rows is no move.
 */
function getMoves(shift: ScreenshotDiffLayoutShift): Move[] {
  const pieces = shift.segments
    .flatMap((segment) => {
      const dx = segment.dx ?? 0;
      return subtract(
        segment.headY,
        segment.headY + segment.height,
        getStripRows(shift.removed, segment),
      ).map(([start, end]) => ({
        ...segment,
        headY: start,
        baseY: start - segment.dy,
        height: end - start,
        dx,
        baseX: segment.x - dx,
      }));
    })
    .sort((a, b) => a.x - b.x || a.headY - b.headY);

  const moves: Move[] = [];
  for (const piece of pieces) {
    const last = moves.at(-1);
    if (
      last &&
      getStripKey(last) === getStripKey(piece) &&
      last.dy === piece.dy &&
      last.dx === piece.dx
    ) {
      last.height = piece.headY + piece.height - last.headY;
    } else {
      moves.push(piece);
    }
  }
  return moves
    .filter((move) => move.height >= MIN_MOVE_HEIGHT)
    .sort((a, b) => a.headY - b.headY || a.x - b.x);
}

/**
 * The two screenshots of a shift lined up, as iris reports them, with the
 * file that holds the mask of the rows as they are paired.
 */
export type LayoutShiftAlignment = NonNullable<
  ScreenshotDiffLayoutShift["alignment"]
> & { maskFileId: string };

/**
 * What a layout shift changes in how a diff reads: the areas left out of its
 * mask, the moves to draw in their place, and the two screenshots lined up
 * when they can be.
 */
export function getLayoutShiftRegions(
  shift: ScreenshotDiffLayoutShift,
  alignedFileId: string | null,
): {
  hidden: Rect[];
  moves: Move[];
  alignment: LayoutShiftAlignment | null;
} {
  return {
    hidden: shift.hidden ?? getHiddenRectsFromBands(shift),
    moves: getMoves(shift),
    // Lined up without its mask, the view would show no change at all.
    alignment:
      shift.alignment && alignedFileId
        ? { ...shift.alignment, maskFileId: alignedFileId }
        : null,
  };
}

/**
 * What a diff's layout shift draws, or null. Hiding pixels with no outline to
 * draw in their place would take them off the screen with nothing to say so:
 * the mask is then shown whole.
 */
export function getShownLayoutShift(
  screenshotDiff: Pick<ScreenshotDiff, "layoutShift" | "alignedFileId">,
) {
  const { layoutShift, alignedFileId } = screenshotDiff;
  const regions = layoutShift
    ? getLayoutShiftRegions(layoutShift, alignedFileId)
    : null;
  return regions?.moves.length ? regions : null;
}
