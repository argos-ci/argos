import { useMemo } from "react";
import { useAtomValue } from "jotai/react";

import { graphql, type DocumentType } from "@/gql";
import type { Rect } from "@/util/color-detection/types";

import { layoutShiftVisibleAtom } from "./OverlayStyle";

const _LayoutShiftFragment = graphql(`
  fragment LayoutShift_LayoutShift on LayoutShift {
    hidden {
      x
      y
      width
      height
    }
    moves {
      x
      baseX
      width
      baseY
      headY
      height
      dy
      dx
    }
  }
`);

const _LayoutShiftAlignmentFragment = graphql(`
  fragment LayoutShift_LayoutShiftAlignment on LayoutShiftAlignment {
    height
    base {
      sourceY
      y
      height
    }
    head {
      sourceY
      y
      height
    }
    blocks {
      x
      y
      width
      height
    }
  }
`);

type LayoutShift = DocumentType<typeof _LayoutShiftFragment>;

export type LayoutShiftMove = LayoutShift["moves"][number];

export type LayoutShiftAlignment = DocumentType<
  typeof _LayoutShiftAlignmentFragment
>;

/** Whether a diff has moved blocks to draw, and so a toggle to show them. */
export function checkDiffHasLayoutShift(diff: {
  layoutShift?: LayoutShift | null;
}): boolean {
  return Boolean(diff.layoutShift?.moves.length);
}

/**
 * An image as large as the mask, opaque everywhere but in `holes`, to
 * intersect the mask with. Holes may overlap.
 */
export function getMaskHolesImageUrl(
  holes: ReadonlyArray<Rect>,
  size: { width: number; height: number },
): string {
  const { width, height } = size;
  const rects = holes
    .map(
      (hole) =>
        `<rect x="${hole.x}" y="${hole.y}" width="${hole.width}" height="${hole.height}"/>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><mask id="m"><rect width="${width}" height="${height}" fill="#fff"/>${rects}</mask><rect width="${width}" height="${height}" mask="url(#m)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * The image that leaves `hidden` out of a diff's mask: what only moved, and
 * in the aligned view the blocks it lines up.
 */
export function useLayoutShiftClipUrl(diff: {
  hidden: ReadonlyArray<Rect> | undefined;
  width?: number | null;
  height?: number | null;
}): string | undefined {
  const { hidden, width, height } = diff;
  return useMemo(
    () =>
      hidden && width && height
        ? getMaskHolesImageUrl(hidden, { width, height })
        : undefined,
    [hidden, width, height],
  );
}

/**
 * How to lay out a diff's two screenshots for moved content to sit side by
 * side, or null to draw them as captured: no cut lines them up, or the
 * reviewer turned layout shifts off.
 */
export function useLayoutShiftAlignment(diff: {
  layoutShift?: LayoutShift | null;
  layoutShiftAlignment?: LayoutShiftAlignment | null;
}): LayoutShiftAlignment | null {
  const visible = useAtomValue(layoutShiftVisibleAtom);
  // Only with the toggle in the toolbar, to go back to the captures.
  return (
    (visible && checkDiffHasLayoutShift(diff) && diff.layoutShiftAlignment) ||
    null
  );
}

/**
 * The moves left to draw in the aligned view, where every block sits at the
 * same height in both screenshots: those that also went sideways, by that
 * distance alone.
 */
export function getSidewaysMoves(
  moves: ReadonlyArray<LayoutShiftMove>,
): LayoutShiftMove[] {
  return moves
    .filter((move) => move.dx !== 0)
    .map((move) => ({ ...move, dy: 0 }));
}

/** A transparent image, to give a box the size of the aligned view. */
export function getBlankImageUrl(size: {
  width: number;
  height: number;
}): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
