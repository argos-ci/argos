import sharp from "sharp";
import { describe, expect, it } from "vitest";

import type { Rect } from "./layout-shift";
import { getChangedRegions, getMaskRegions } from "./mask-regions";

const WIDTH = 400;
const HEIGHT = 300;

function createAlpha(rects: Rect[]) {
  const alpha = new Uint8Array(WIDTH * HEIGHT);
  for (const { x, y, width, height } of rects) {
    for (let row = y; row < y + height; row++) {
      alpha.fill(255, row * WIDTH + x, row * WIDTH + x + width);
    }
  }
  return alpha;
}

function getRegions(rects: Rect[]) {
  return getChangedRegions(createAlpha(rects), {
    width: WIDTH,
    height: HEIGHT,
  });
}

describe("getChangedRegions", () => {
  it("returns nothing for an empty mask", () => {
    expect(getRegions([])).toEqual([]);
  });

  it("keeps the exact bounds of distant changes, top to bottom", () => {
    const top = { x: 210, y: 5, width: 7, height: 3 };
    const bottom = { x: 3, y: 201, width: 90, height: 40 };
    const corner = { x: WIDTH - 1, y: HEIGHT - 1, width: 1, height: 1 };
    expect(getRegions([corner, bottom, top])).toEqual([top, bottom, corner]);
  });

  it("joins the letters of a word", () => {
    expect(
      getRegions([
        { x: 20, y: 40, width: 6, height: 12 },
        { x: 30, y: 40, width: 6, height: 12 },
        { x: 40, y: 44, width: 6, height: 12 },
      ]),
    ).toEqual([{ x: 20, y: 40, width: 26, height: 16 }]);
  });

  it("joins the words of a line before two lines", () => {
    const words = [10, 80, 150, 220, 290, 360].map((x) => ({
      x,
      y: 20,
      width: 20,
      height: 10,
    }));
    const line = { x: 10, y: 200, width: 20, height: 10 };
    const regions = getRegions([...words, line]);
    expect(regions).toHaveLength(5);
    expect(regions.at(-1)).toEqual(line);
    expect(regions.slice(0, -1).every((region) => region.height === 10)).toBe(
      true,
    );
  });

  it("holds every changed pixel of a noisy mask in a few regions", () => {
    const pixels = Array.from({ length: 500 }, (_, index) => ({
      x: (index * 151) % WIDTH,
      y: (index * 83) % HEIGHT,
      width: 1,
      height: 1,
    }));
    const regions = getRegions(pixels);
    expect(regions.length).toBeLessThanOrEqual(5);
    for (const { x, y } of pixels) {
      expect(
        regions.some(
          (region) =>
            x >= region.x &&
            x < region.x + region.width &&
            y >= region.y &&
            y < region.y + region.height,
        ),
      ).toBe(true);
    }
  });
});

describe("getMaskRegions", () => {
  it("leaves out the hidden areas, even past the edges of the mask", async () => {
    const changed = { x: 10, y: 10, width: 30, height: 10 };
    const moved = { x: 100, y: 200, width: 300, height: 100 };
    const alpha = createAlpha([changed, moved]);
    const mask = await sharp(
      Buffer.from([...alpha].flatMap((value) => [255, 0, 0, value])),
      { raw: { width: WIDTH, height: HEIGHT, channels: 4 } },
    )
      .png()
      .toBuffer();
    expect(await getMaskRegions(mask, [])).toEqual([changed, moved]);
    expect(await getMaskRegions(mask, [{ ...moved, height: 150 }])).toEqual([
      changed,
    ]);
  });
});
