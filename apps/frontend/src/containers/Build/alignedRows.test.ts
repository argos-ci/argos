import { describe, expect, test } from "vitest";

import {
  alignRect,
  alignY,
  getBlankRows,
  unalignY,
  type AlignedRows,
} from "./alignedRows";

// A 400 px screenshot left blank for 30 rows from 90, where the other one has
// a banner.
const cut: AlignedRows = [
  { sourceY: 0, y: 0, height: 90 },
  { sourceY: 90, y: 120, height: 310 },
];

describe("alignY", () => {
  test.each([
    ["a row before the blank", 40, 40],
    ["the row the screenshot is cut at", 90, 120],
    ["a row after the blank", 200, 230],
    ["a row past the screenshot", 420, 450],
  ])("%s", (_name, sourceY, expected) => {
    expect(alignY(cut, sourceY)).toBe(expected);
  });
});

describe("unalignY", () => {
  test.each([
    ["a row before the blank", 40, 40],
    ["a row of the blank", 100, 90],
    ["a row after the blank", 230, 200],
    ["a row past the screenshot", 450, 420],
  ])("%s", (_name, y, expected) => {
    expect(unalignY(cut, y)).toBe(expected);
  });
});

test("alignRect ends an area at the cut, and stretches one that crosses it", () => {
  expect(alignRect(cut, { x: 5, y: 60, height: 30 })).toEqual({
    x: 5,
    y: 60,
    height: 30,
  });
  expect(alignRect(cut, { x: 5, y: 60, height: 50 })).toEqual({
    x: 5,
    y: 60,
    height: 80,
  });
});

test("getBlankRows lists the rows left blank, down to the end of the view", () => {
  expect(getBlankRows(cut, 430)).toEqual([{ y: 90, height: 30 }]);
  expect(getBlankRows(cut, 450)).toEqual([
    { y: 90, height: 30 },
    { y: 430, height: 20 },
  ]);
  expect(getBlankRows([{ sourceY: 0, y: 0, height: 430 }], 430)).toEqual([]);
});
