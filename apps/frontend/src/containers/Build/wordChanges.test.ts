import { describe, expect, test } from "vitest";

import {
  getHiddenTextAreas,
  getWordMark,
  growToJpegBlocks,
} from "./wordChanges";

const line = {
  __typename: "Rect" as const,
  x: 40,
  y: 140,
  width: 300,
  height: 20,
};
const word = { ...line, x: 100, y: 142, width: 50, height: 16 };

describe("getHiddenTextAreas", () => {
  test.each([
    ["words were added", { removed: [], added: [word], cut: [] }, [line]],
    ["words are gone", { removed: [word], added: [], cut: [word] }, [line]],
    ["the whole text is gone", { removed: [word], added: [], cut: [] }, []],
  ])("when %s", (_, words, expected) => {
    expect(
      getHiddenTextAreas([
        { __typename: "WordChange", ...words, hidden: [line] },
      ]),
    ).toEqual(expected);
  });
});

test("getWordMark leaves a margin around the word, within the screenshot", () => {
  expect(getWordMark(word)).toEqual({ x: 98, y: 140, width: 54, height: 20 });
  expect(getWordMark({ x: 1, y: 0, width: 50, height: 16 })).toEqual({
    x: 0,
    y: 0,
    width: 53,
    height: 18,
  });
});

test("growToJpegBlocks covers every block the area is on", () => {
  expect(growToJpegBlocks(line)).toEqual({
    x: 31,
    y: 127,
    width: 322,
    height: 34,
  });
});
