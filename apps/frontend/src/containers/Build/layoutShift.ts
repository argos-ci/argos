import { useMemo } from "react";
import { useAtomValue } from "jotai/react";

import { graphql, type DocumentType } from "@/gql";
import type { Rect } from "@/util/color-detection/types";

import { alignY } from "./alignedRows";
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
    hidden {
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
 * intersect the mask with. The holes never overlap — strips are disjoint and
 * so are the rows cut from each — so even-odd filling punches each one out.
 */
export function getMaskHolesImageUrl(
  holes: ReadonlyArray<Rect>,
  size: { width: number; height: number },
): string {
  const { width, height } = size;
  const path = [
    `M0 0H${width}V${height}H0Z`,
    ...holes.map(
      (hole) =>
        `M${hole.x} ${hole.y}h${hole.width}v${hole.height}h${-hole.width}Z`,
    ),
  ].join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><path fill-rule="evenodd" d="${path}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * The image that leaves what only moved out of a diff's mask. `hidden` is
 * what to leave out when it is not the diff's own: the aligned view's.
 */
export function useLayoutShiftClipUrl(diff: {
  layoutShift?: LayoutShift | null;
  width?: number | null;
  height?: number | null;
  hidden?: ReadonlyArray<Rect> | undefined;
}): string | undefined {
  const { width, height } = diff;
  const hidden = diff.hidden ?? diff.layoutShift?.hidden;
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
 * side, or null to draw them as captured: nothing moved up or down, or the
 * reviewer turned layout shifts off.
 */
export function useLayoutShiftAlignment(diff: {
  layoutShift?: LayoutShift | null;
  layoutShiftAlignment?: LayoutShiftAlignment | null;
}): LayoutShiftAlignment | null {
  const visible = useAtomValue(layoutShiftVisibleAtom);
  // Without a shift to show there is no toggle to go back to the captures.
  return (visible && diff.layoutShift && diff.layoutShiftAlignment) || null;
}

/**
 * The moves the aligned view does not already show: there, a block that only
 * moved with the page sits at the same height in both screenshots.
 */
export function getUnalignedMoves(
  moves: ReadonlyArray<LayoutShiftMove>,
  alignment: LayoutShiftAlignment,
): LayoutShiftMove[] {
  return moves.filter(
    (move) =>
      move.dx !== 0 ||
      alignY(alignment.base, move.baseY) !== alignY(alignment.head, move.headY),
  );
}

/** A transparent image, to give a box the size of the aligned view. */
export function getBlankImageUrl(size: {
  width: number;
  height: number;
}): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
