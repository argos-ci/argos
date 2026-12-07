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
    maskUrl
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

/** The image that leaves what only moved out of a diff's mask. */
export function useLayoutShiftClipUrl(diff: {
  layoutShift?: LayoutShift | null;
  width?: number | null;
  height?: number | null;
}): string | undefined {
  const { layoutShift, width, height } = diff;
  return useMemo(
    () =>
      layoutShift && width && height
        ? getMaskHolesImageUrl(layoutShift.hidden, { width, height })
        : undefined,
    [layoutShift, width, height],
  );
}

/**
 * How to lay out a diff's two screenshots for moved content to sit side by
 * side, or null to draw them as captured: no cut lines them up, or the
 * reviewer turned layout shifts off.
 */
export function useLayoutShiftAlignment(diff: {
  layoutShift?:
    | (LayoutShift & { alignment?: LayoutShiftAlignment | null })
    | null;
}): LayoutShiftAlignment | null {
  const visible = useAtomValue(layoutShiftVisibleAtom);
  return (
    (visible && checkDiffHasLayoutShift(diff) && diff.layoutShift?.alignment) ||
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
