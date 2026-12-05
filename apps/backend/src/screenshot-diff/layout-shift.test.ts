import { describe, expect, test } from "vitest";

import type { ScreenshotDiffLayoutShift } from "@/database/models";

import { getLayoutShiftAlignment, getLayoutShiftRegions } from "./layout-shift";

function segment(
  x: number,
  width: number,
  baseY: number,
  headY: number,
  height: number,
  dx = 0,
) {
  return {
    x,
    width,
    baseY,
    headY,
    height,
    dy: headY - baseY,
    dx,
    baseX: x - dx,
  };
}

function band(x: number, y: number, width: number, height: number) {
  return { x, y, width, height };
}

type Shift = Omit<ScreenshotDiffLayoutShift, "shiftedPixels">;

function hidden(shift: Shift) {
  return getLayoutShiftRegions({ ...shift, shiftedPixels: 1 }).hidden;
}

function moves(shift: Shift) {
  return getLayoutShiftRegions({ ...shift, shiftedPixels: 1 }).moves;
}

// A 30 px banner pushed in at y = 90 of a 200 px wide strip: what was below
// it now starts at 120, and the page grew to 430 px.
const banner: Shift = {
  segments: [segment(0, 200, 90, 120, 310)],
  inserted: [band(0, 90, 200, 30)],
  removed: [],
};

describe("hidden areas", () => {
  test.each<[string, Shift, ReturnType<typeof hidden>]>([
    [
      "hides where the block is and was, around its new rows",
      banner,
      [band(0, 120, 200, 310)],
    ],
    [
      "keeps removed rows, and merges bands that overlap",
      {
        segments: [segment(10, 50, 40, 20, 60)],
        inserted: [band(10, 100, 50, 10)],
        removed: [band(10, 20, 50, 20), band(10, 105, 50, 15)],
      },
      [band(10, 40, 50, 60)],
    ],
    [
      "hides each strip on its own",
      {
        segments: [segment(0, 100, 10, 50, 40), segment(300, 80, 0, 20, 60)],
        inserted: [band(300, 0, 80, 20)],
        removed: [],
      },
      [band(0, 10, 100, 80), band(300, 20, 80, 60)],
    ],
    [
      "hides nothing without a segment",
      { segments: [], inserted: [], removed: [] },
      [],
    ],
    [
      "takes the areas iris reports over the bands",
      {
        ...banner,
        hidden: [band(0, 120, 200, 100), band(250, 120, 60, 40)],
      },
      [band(0, 120, 200, 100), band(250, 120, 60, 40)],
    ],
  ])("%s", (_name, shift, expected) => {
    expect(hidden(shift)).toEqual(expected);
  });
});

describe("moves", () => {
  test.each<[string, Shift, ReturnType<typeof moves>]>([
    ["keeps a block that moved", banner, [segment(0, 200, 90, 120, 310)]],
    [
      "drops a block that only sits over removed rows",
      {
        // The rows of a table that changed colour, matching rows elsewhere
        // by coincidence: every one of them is a real change.
        segments: [segment(0, 100, 224, 190, 13)],
        inserted: [],
        removed: [band(0, 190, 100, 34)],
      },
      [],
    ],
    [
      "starts a block after the removed rows it sits over, and drops what is too thin",
      {
        segments: [segment(0, 100, 0, 50, 100), segment(0, 100, 200, 300, 12)],
        inserted: [band(0, 0, 100, 50)],
        // Leaves 60-150 of the first block, and a 2 px sliver of the second.
        removed: [band(0, 50, 100, 10), band(0, 302, 100, 10)],
      },
      [segment(0, 100, 10, 60, 90)],
    ],
    [
      "joins parts that moved together across the rows between them",
      {
        // A page pushed down 30 px, found in three pieces a row apart, one of
        // them over a removed row.
        segments: [
          segment(0, 100, 90, 120, 100),
          segment(0, 100, 191, 221, 50),
          segment(0, 100, 242, 272, 60),
        ],
        inserted: [band(0, 90, 100, 30), band(0, 220, 100, 1)],
        removed: [band(0, 300, 100, 1)],
      },
      [segment(0, 100, 90, 120, 212)],
    ],
    [
      "joins touching parts that moved together, not the others",
      {
        segments: [
          segment(0, 100, 10, 40, 20),
          segment(0, 100, 30, 60, 20),
          segment(0, 100, 70, 80, 20),
          segment(200, 50, 10, 100, 20),
        ],
        inserted: [],
        removed: [],
      },
      [
        segment(0, 100, 10, 40, 40),
        segment(0, 100, 70, 80, 20),
        segment(200, 50, 10, 100, 20),
      ],
    ],
    [
      "keeps how far a block moved sideways, and joins only what moved alike",
      {
        segments: [
          segment(100, 80, 10, 10, 20, -8),
          segment(100, 80, 30, 30, 20, -8),
          segment(100, 80, 50, 50, 20, 1),
        ],
        inserted: [],
        removed: [],
      },
      [segment(100, 80, 10, 10, 40, -8), segment(100, 80, 50, 50, 20, 1)],
    ],
    [
      "reads removed rows of its own strip only",
      {
        segments: [segment(0, 100, 0, 20, 30), segment(200, 100, 0, 20, 30)],
        inserted: [],
        removed: [band(200, 20, 100, 30)],
      },
      [segment(0, 100, 0, 20, 30)],
    ],
  ])("%s", (_name, shift, expected) => {
    expect(moves(shift)).toEqual(expected);
  });
});

describe("alignment", () => {
  type Sizes = Parameters<typeof getLayoutShiftAlignment>[1];

  function alignment(shift: Shift, sizes: Sizes) {
    return getLayoutShiftAlignment({ ...shift, shiftedPixels: 1 }, sizes);
  }

  /** Where the rows go, without what the view hides of the mask. */
  function alignedRows(shift: Shift, sizes: Sizes) {
    const result = alignment(shift, sizes);
    return (
      result && { height: result.height, base: result.base, head: result.head }
    );
  }

  function rows(sourceY: number, y: number, height: number) {
    return { sourceY, y, height };
  }

  // The banner's page: 400 px tall before, 430 px after.
  const grown: Sizes = { width: 200, baseHeight: 400, headHeight: 430 };
  const shrunk: Sizes = { width: 200, baseHeight: 430, headHeight: 400 };
  const level: Sizes = { width: 200, baseHeight: 400, headHeight: 400 };

  test.each<[string, Shift, Sizes, ReturnType<typeof alignedRows>]>([
    [
      "leaves the base blank where the head has new rows",
      banner,
      grown,
      {
        height: 430,
        base: [rows(0, 0, 90), rows(90, 120, 310)],
        head: [rows(0, 0, 430)],
      },
    ],
    [
      "leaves the head blank where rows of the base are gone",
      {
        segments: [segment(0, 200, 120, 90, 310)],
        inserted: [],
        removed: [band(0, 90, 200, 30)],
      },
      shrunk,
      {
        height: 430,
        base: [rows(0, 0, 430)],
        head: [rows(0, 0, 90), rows(90, 120, 310)],
      },
    ],
    [
      "puts the blank in front of the new rows, not where the block starts",
      {
        // The new rows start at 62: iris reports their content, not the 8
        // rows of background between it and the block.
        segments: [segment(0, 200, 70, 100, 330)],
        inserted: [band(0, 62, 200, 20)],
        removed: [],
      },
      grown,
      {
        height: 430,
        base: [rows(0, 0, 62), rows(62, 92, 338)],
        head: [rows(0, 0, 430)],
      },
    ],
    [
      "comes back level after rows added then removed",
      {
        segments: [segment(0, 200, 90, 120, 180)],
        inserted: [band(0, 90, 200, 30)],
        removed: [band(0, 270, 200, 30)],
      },
      level,
      {
        height: 430,
        base: [rows(0, 0, 90), rows(90, 120, 310)],
        head: [rows(0, 0, 300), rows(300, 330, 100)],
      },
    ],
    [
      "reads blocks a row apart as one",
      {
        segments: [
          segment(0, 200, 90, 120, 100),
          segment(0, 200, 191, 221, 209),
        ],
        inserted: [band(0, 90, 200, 30), band(0, 220, 200, 1)],
        removed: [],
      },
      grown,
      {
        height: 430,
        base: [rows(0, 0, 90), rows(90, 120, 310)],
        head: [rows(0, 0, 430)],
      },
    ],
    [
      "pairs replaced content from the top",
      {
        segments: [segment(0, 200, 160, 200, 240)],
        inserted: [band(0, 100, 200, 100)],
        removed: [band(0, 100, 200, 60)],
      },
      { width: 200, baseHeight: 400, headHeight: 440 },
      {
        height: 440,
        base: [rows(0, 0, 160), rows(160, 200, 240)],
        head: [rows(0, 0, 440)],
      },
    ],
    [
      "reads two columns pushed by the same amount as one block",
      {
        segments: [
          segment(0, 100, 90, 120, 310),
          segment(100, 100, 150, 180, 100),
        ],
        inserted: [band(0, 90, 100, 30), band(100, 90, 100, 30)],
        removed: [],
      },
      grown,
      {
        height: 430,
        base: [rows(0, 0, 90), rows(90, 120, 310)],
        head: [rows(0, 0, 430)],
      },
    ],
    [
      // The block that crosses would be left 230 px off.
      "aligns nothing when two blocks cross",
      {
        segments: [
          segment(0, 200, 200, 230, 200),
          segment(0, 200, 300, 100, 40),
        ],
        inserted: [band(0, 200, 200, 30)],
        removed: [],
      },
      grown,
      null,
    ],
    [
      "aligns nothing when two columns moved by different amounts",
      {
        segments: [
          segment(0, 100, 90, 120, 300),
          segment(100, 100, 90, 190, 250),
        ],
        inserted: [band(0, 90, 100, 30), band(100, 90, 100, 100)],
        removed: [],
      },
      { width: 200, baseHeight: 400, headHeight: 440 },
      null,
    ],
    [
      "aligns nothing when a column moved less than the rows were cut",
      {
        // A sidebar and the content pushed 30 px, then the content 30 px more.
        segments: [
          segment(0, 60, 0, 30, 250),
          segment(0, 60, 251, 281, 349),
          segment(60, 140, 0, 30, 300),
          segment(60, 140, 300, 360, 300),
        ],
        inserted: [
          band(0, 0, 200, 30),
          band(0, 280, 60, 1),
          band(60, 330, 140, 30),
        ],
        removed: [],
      },
      { width: 200, baseHeight: 600, headHeight: 660 },
      null,
    ],
    [
      "aligns nothing when two blocks swapped",
      {
        segments: [
          segment(0, 200, 100, 200, 100),
          segment(0, 200, 200, 100, 100),
        ],
        inserted: [],
        removed: [],
      },
      level,
      null,
    ],
    [
      "aligns nothing on a match by coincidence",
      {
        segments: [segment(0, 200, 224, 190, 13)],
        inserted: [],
        removed: [band(0, 190, 200, 34)],
      },
      level,
      null,
    ],
    [
      "aligns nothing on a narrow column",
      {
        segments: [segment(0, 80, 90, 120, 310)],
        inserted: [band(0, 90, 80, 30)],
        removed: [],
      },
      grown,
      null,
    ],
    [
      "aligns nothing when content only moved sideways",
      {
        segments: [segment(0, 200, 90, 90, 100, 8)],
        inserted: [],
        removed: [],
      },
      level,
      null,
    ],
  ])("%s", (_name, shift, sizes, expected) => {
    expect(alignedRows(shift, sizes)).toEqual(expected);
  });

  test("gives the blocks it lines up, where they are in the head", () => {
    expect(
      alignment(
        {
          segments: [
            segment(0, 200, 120, 90, 310),
            // Too narrow to line anything up.
            segment(250, 60, 120, 90, 40),
          ],
          inserted: [],
          removed: [band(0, 90, 200, 30)],
        },
        { ...shrunk, width: 400 },
      )?.blocks,
    ).toEqual([band(0, 90, 200, 310)]);
  });
});
