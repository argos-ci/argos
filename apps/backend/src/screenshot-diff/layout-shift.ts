import type { ScreenshotDiffLayoutShift } from "@/database/models";

type Rect = { x: number; y: number; width: number; height: number };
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
 * instead, top to bottom. A block's rows that sit over removed rows of the
 * base are real changes, so they stay in the mask and are no move of their
 * own. Parts of a strip that follow one another and moved by the same amount
 * are one move, whatever lies between them: a page pushed down as a whole
 * comes in pieces a row apart, and one outline says it better than eight.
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

type Rows = { sourceY: number; y: number; height: number };

export type LayoutShiftAlignment = {
  /** Rows of the aligned view. */
  height: number;
  base: Rows[];
  head: Rows[];
  /**
   * Areas of the mask to leave out of the aligned view, none overlapping
   * another: those that only moved, and the blocks the view lines up. Over
   * such a block the mask shows the rows the base lost, which the view puts
   * in front of a blank instead.
   */
  hidden: Rect[];
};

/** `rect` without what `hole` covers of it, in up to four pieces. */
function subtractRect(rect: Rect, hole: Rect): Rect[] {
  const left = Math.max(rect.x, hole.x);
  const right = Math.min(rect.x + rect.width, hole.x + hole.width);
  const top = Math.max(rect.y, hole.y);
  const bottom = Math.min(rect.y + rect.height, hole.y + hole.height);
  if (left >= right || top >= bottom) {
    return [rect];
  }
  return [
    { ...rect, height: top - rect.y },
    { ...rect, y: bottom, height: rect.y + rect.height - bottom },
    { x: rect.x, y: top, width: left - rect.x, height: bottom - top },
    {
      x: right,
      y: top,
      width: rect.x + rect.width - right,
      height: bottom - top,
    },
  ].filter((piece) => piece.width > 0 && piece.height > 0);
}

/**
 * The blocks that say where a row of the base is in the head: the tallest
 * first, each kept when it sits in the same order as the ones before it in
 * both screenshots. Rows are cut across the whole width, so only a block at
 * least half as wide as the mask decides for its rows.
 */
function getAnchors(
  shift: ScreenshotDiffLayoutShift,
  width: number,
): Segment[] {
  const anchors: Segment[] = [];
  const candidates = shift.segments
    .filter((segment) => segment.width * 2 >= width)
    .sort((a, b) => b.height - a.height || a.headY - b.headY);
  for (const candidate of candidates) {
    const fits = anchors.every((anchor) => {
      const isAbove =
        candidate.headY + candidate.height <= anchor.headY &&
        candidate.baseY + candidate.height <= anchor.baseY;
      const isBelow =
        candidate.headY >= anchor.headY + anchor.height &&
        candidate.baseY >= anchor.baseY + anchor.height;
      return isAbove || isBelow;
    });
    if (fits) {
      anchors.push(candidate);
    }
  }
  return anchors.sort((a, b) => a.headY - b.headY);
}

/** The first row a band covers in `[start, end)`, if any. */
function getFirstBandRow(
  bands: Rect[],
  start: number,
  end: number,
): number | null {
  const rows = bands
    .filter((band) => band.y < end && band.y + band.height > start)
    .map((band) => Math.max(band.y, start));
  return rows.length > 0 ? Math.min(...rows) : null;
}

function pushRows(list: Rows[], rows: Rows) {
  if (rows.height === 0) {
    return;
  }
  const last = list.at(-1);
  if (
    last &&
    last.sourceY + last.height === rows.sourceY &&
    last.y + last.height === rows.y
  ) {
    last.height += rows.height;
  } else {
    list.push({ ...rows });
  }
}

/**
 * Where the rows of each screenshot go for moved content to sit side by side,
 * as in the split view of a text diff: the screenshot that has fewer rows
 * between two blocks that moved is cut there and left blank for the
 * difference. Null when no rows are left blank: nothing moved down or up
 * across the mask.
 */
export function getLayoutShiftAlignment(
  shift: ScreenshotDiffLayoutShift,
  size: {
    /** Width of the mask. */
    width: number;
    baseHeight: number;
    headHeight: number;
  },
): LayoutShiftAlignment | null {
  const base: Rows[] = [];
  const head: Rows[] = [];
  let baseY = 0;
  let headY = 0;
  let y = 0;
  let blankRows = 0;
  const end = { baseY: size.baseHeight, headY: size.headHeight, height: 0 };
  const anchors = getAnchors(shift, size.width);
  // Without a block to line up, two heights that differ say nothing of where
  // the rows went.
  if (anchors.length === 0) {
    return null;
  }
  for (const anchor of [...anchors, end]) {
    // Between two blocks, the screenshot with fewer rows is cut for a blank.
    const baseRows = anchor.baseY - baseY;
    const headRows = anchor.headY - headY;
    const [short, long] =
      headRows > baseRows
        ? [
            { rows: base, y: baseY, count: baseRows },
            { rows: head, y: headY, count: headRows, alone: shift.inserted },
          ]
        : [
            { rows: head, y: headY, count: headRows },
            { rows: base, y: baseY, count: baseRows, alone: shift.removed },
          ];
    const shortRows = short.count;
    const blank = long.count - short.count;
    // The blank faces the first rows the other screenshot is alone to have,
    // or closes the gap when iris reports none.
    const aloneRow = getFirstBandRow(long.alone, long.y, long.y + long.count);
    const before =
      aloneRow === null ? shortRows : Math.min(aloneRow - long.y, shortRows);
    pushRows(short.rows, { sourceY: short.y, y, height: before });
    pushRows(short.rows, {
      sourceY: short.y + before,
      y: y + before + blank,
      height: shortRows - before,
    });
    pushRows(long.rows, { sourceY: long.y, y, height: long.count });
    y += shortRows + blank;
    blankRows += blank;
    pushRows(base, { sourceY: anchor.baseY, y, height: anchor.height });
    pushRows(head, { sourceY: anchor.headY, y, height: anchor.height });
    y += anchor.height;
    baseY = anchor.baseY + anchor.height;
    headY = anchor.headY + anchor.height;
  }
  if (blankRows === 0) {
    return null;
  }
  const blocks = anchors.map((anchor) => ({
    x: anchor.x,
    y: anchor.headY,
    width: anchor.width,
    height: anchor.height,
  }));
  const moved = (shift.hidden ?? getHiddenRectsFromBands(shift)).flatMap(
    (rect) =>
      blocks.reduce(
        (pieces, block) =>
          pieces.flatMap((piece) => subtractRect(piece, block)),
        [rect],
      ),
  );
  return { height: y, base, head, hidden: [...blocks, ...moved] };
}

/**
 * What a layout shift changes in how a diff reads: the areas left out of its
 * mask, and the moves to draw in their place.
 */
export function getLayoutShiftRegions(shift: ScreenshotDiffLayoutShift): {
  hidden: Rect[];
  moves: Move[];
} {
  return {
    hidden: shift.hidden ?? getHiddenRectsFromBands(shift),
    moves: getMoves(shift),
  };
}
