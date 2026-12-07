import { invariant } from "@argos/util/invariant";

import type { LayoutShiftAlignment } from "./layoutShift";

/**
 * Consecutive rows of a screenshot and where they start in the aligned view,
 * top to bottom: a layout shift is shown by cutting each screenshot where the
 * other has rows it lacks, so that what moved sits side by side. Between two
 * runs the screenshot is left blank.
 */
export type AlignedRows = ReadonlyArray<
  Omit<LayoutShiftAlignment["base"][number], "__typename">
>;

/**
 * Where a row of a screenshot is in the aligned view. A row the screenshot
 * does not have (the mask is as tall as the taller of the two) follows its
 * last one.
 */
export function alignY(rows: AlignedRows, sourceY: number): number {
  const run = rows.findLast((run) => run.sourceY <= sourceY);
  invariant(run, "An aligned screenshot has no run from its first row");
  return run.y + sourceY - run.sourceY;
}

/**
 * The row of a screenshot at a row of the aligned view. A blank answers with
 * the row drawn after it.
 */
export function unalignY(rows: AlignedRows, y: number): number {
  const next = rows.find((run) => run.y + run.height > y) ?? rows.at(-1);
  invariant(next, "An aligned screenshot has no rows");
  return next.sourceY + Math.max(0, y - next.y);
}

/** An area of a screenshot, in the aligned view. */
export function alignRect<TRect extends { y: number; height: number }>(
  rows: AlignedRows,
  rect: TRect,
): TRect {
  const y = alignY(rows, rect.y);
  // From its last row, not the one after: an area that stops where the
  // screenshot is cut must not stretch over the blank that follows.
  const bottom =
    rect.height > 0 ? alignY(rows, rect.y + rect.height - 1) + 1 : y;
  return { ...rect, y, height: bottom - y };
}

/**
 * The rows a screenshot leaves blank in an aligned view `height` rows tall,
 * top to bottom.
 */
export function getBlankRows(
  rows: AlignedRows,
  height: number,
): Array<{ y: number; height: number }> {
  const blanks = [];
  let y = 0;
  for (const run of [...rows, { y: height, height: 0 }]) {
    if (run.y > y) {
      blanks.push({ y, height: run.y - y });
    }
    y = run.y + run.height;
  }
  return blanks;
}
