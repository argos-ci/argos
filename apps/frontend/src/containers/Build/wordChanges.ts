import { useMemo } from "react";

import { graphql, type DocumentType } from "@/gql";
import type { Rect } from "@/util/color-detection/types";

import { alignRect, type AlignedRows } from "./alignedRows";
import { getAreasImageUrl, getMaskHolesImageUrl } from "./layoutShift";

const _WordChangeFragment = graphql(`
  fragment ChangedWords_WordChange on WordChange {
    hidden {
      x
      y
      width
      height
    }
    removed {
      x
      y
      width
      height
    }
    added {
      x
      y
      width
      height
    }
    cut {
      x
      y
      width
      height
    }
  }
`);

type WordChange = DocumentType<typeof _WordChangeFragment>;

type Size = { width: number; height: number };

/** The words of a text to mark in one of the screenshots. */
function getMarkedWords(change: WordChange, side: "base" | "head") {
  return side === "base" ? change.removed : [...change.added, ...change.cut];
}

/**
 * The areas left out of a diff's mask because the changes mark their words
 * instead. A text that is gone has none to mark there: it stays in the mask,
 * or nothing would say it changed.
 */
export function getHiddenTextAreas(
  wordChanges: ReadonlyArray<WordChange> | null | undefined,
): Rect[] {
  return (wordChanges ?? [])
    .filter((change) => getMarkedWords(change, "head").length > 0)
    .flatMap((change) => change.hidden);
}

/** Side of the squares of pixels a JPEG compresses together. */
const JPEG_BLOCK_SIZE = 16;

/**
 * An area of a mask with all that a JPEG of it smears it over: its blocks, and
 * a pixel around them, where browsers blend the colours of neighbours. The
 * detector of changed areas reads a JPEG, and takes the least trace left
 * around a text for a change.
 */
export function growToJpegBlocks(area: Rect): Rect {
  const start = (value: number) =>
    Math.max(0, Math.floor(value / JPEG_BLOCK_SIZE) * JPEG_BLOCK_SIZE - 1);
  const end = (value: number) =>
    Math.ceil(value / JPEG_BLOCK_SIZE) * JPEG_BLOCK_SIZE + 1;
  const x = start(area.x);
  const y = start(area.y);
  return {
    x,
    y,
    width: end(area.x + area.width) - x,
    height: end(area.y + area.height) - y,
  };
}

/**
 * Where to mark words in the pane: around them rather than on the edge of
 * their letters, but short of the next word.
 */
export function getWordMark(word: Rect): Rect {
  const margin = Math.max(1, Math.round(word.height * 0.12));
  const x = Math.max(0, word.x - margin);
  const y = Math.max(0, word.y - margin);
  return {
    x,
    y,
    width: word.x + word.width + margin - x,
    height: word.y + word.height + margin - y,
  };
}

/** The smallest area that holds all of `rects`, which must not be empty. */
function getBounds(rects: ReadonlyArray<Rect>): Rect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

/**
 * What marks the changed words of a screenshot in its pane, or null when
 * there are none to mark.
 */
export function useChangedWords(props: {
  wordChanges: ReadonlyArray<WordChange> | null | undefined;
  side: "base" | "head";
  /** Where the screenshot's rows are drawn, when it is cut to align it. */
  rows: AlignedRows | undefined;
  /** What the pane lays out, in pixels of the screenshot. */
  layoutSize: Size | undefined;
}) {
  const { wordChanges, side, rows, layoutSize } = props;
  return useMemo(() => {
    const texts = (wordChanges ?? [])
      .map((change) =>
        getMarkedWords(change, side).map((word) =>
          getWordMark(rows ? alignRect(rows, word) : word),
        ),
      )
      .filter((marks) => marks.length > 0);
    if (!layoutSize || texts.length === 0) {
      return null;
    }
    return {
      marksUrl: getAreasImageUrl(texts.flat(), layoutSize, { rounded: true }),
      /** One area per text, for what steps through the changes. */
      areas: texts.map(getBounds),
      /** Cuts the texts out of the mask of the pane. */
      clipUrl: getMaskHolesImageUrl(
        getHiddenTextAreas(wordChanges),
        layoutSize,
      ),
    };
  }, [wordChanges, side, rows, layoutSize]);
}
