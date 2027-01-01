import { invariant } from "@argos/util/invariant";
import { minBy } from "lodash-es";
import sharp from "sharp";

import type { Rect } from "./layout-shift";

/** Inclusive bounds of the changed pixels of a tile, or of several. */
type Bounds = { left: number; top: number; right: number; bottom: number };

/** The tiles that hold a changed pixel, by their index in reading order. */
type Grid = { columns: number; tiles: Map<number, Bounds> };

/** Past this many, regions read as noise instead of saying where to look. */
export const MAX_REGIONS = 5;

/** Changed pixels closer than this belong together: about a line of text. */
const TILE_SIZE = 16;

/** Bounds joined pair by pair, in cubic time: a noisy mask has thousands. */
const MAX_JOINED_PAIRWISE = 64;

function join(a: Bounds, b: Bounds): Bounds {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function getArea({ left, top, right, bottom }: Bounds) {
  return (right - left + 1) * (bottom - top + 1);
}

function buildGrid(alpha: Uint8Array, width: number, height: number): Grid {
  const columns = Math.ceil(width / TILE_SIZE);
  const tiles: Grid["tiles"] = new Map();
  const blankRow = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    // Nearly every row is blank, and comparing it natively is 20 times faster.
    const row = alpha.subarray(y * width, (y + 1) * width);
    if (Buffer.compare(row, blankRow) === 0) {
      continue;
    }
    const rowStart = Math.floor(y / TILE_SIZE) * columns;
    for (let x = 0; x < width; x++) {
      if (row[x] === 0) {
        continue;
      }
      const index = rowStart + Math.floor(x / TILE_SIZE);
      const tile = tiles.get(index);
      if (tile) {
        tile.left = Math.min(tile.left, x);
        tile.right = Math.max(tile.right, x);
        tile.bottom = y;
      } else {
        tiles.set(index, { left: x, top: y, right: x, bottom: y });
      }
    }
  }
  return { columns, tiles };
}

/** The same grid with tiles twice as large. */
function coarsen(grid: Grid): Grid {
  const columns = Math.ceil(grid.columns / 2);
  const tiles: Grid["tiles"] = new Map();
  for (const [index, tile] of grid.tiles) {
    const column = Math.floor((index % grid.columns) / 2);
    const row = Math.floor(index / grid.columns / 2);
    const target = row * columns + column;
    const joined = tiles.get(target);
    tiles.set(target, joined ? join(joined, tile) : tile);
  }
  return { columns, tiles };
}

/** Bounds of each set of tiles that touch, diagonals included. */
function getConnectedBounds({ columns, tiles }: Grid): Bounds[] {
  const remaining = new Map(tiles);
  const result: Bounds[] = [];
  for (const [start, tile] of remaining) {
    remaining.delete(start);
    let bounds = tile;
    const queue = [start];
    for (let index = queue.pop(); index !== undefined; index = queue.pop()) {
      const column = index % columns;
      const firstColumn = Math.max(column - 1, 0);
      const lastColumn = Math.min(column + 1, columns - 1);
      for (const rowStart of [-columns, 0, columns]) {
        for (let x = firstColumn; x <= lastColumn; x++) {
          const neighbor = index - column + rowStart + x;
          const neighborTile = remaining.get(neighbor);
          if (neighborTile) {
            bounds = join(bounds, neighborTile);
            remaining.delete(neighbor);
            queue.push(neighbor);
          }
        }
      }
    }
    result.push(bounds);
  }
  return result;
}

/**
 * Join bounds two by two until `MAX_REGIONS` are left, starting with the pair
 * that takes in the least unchanged area: the words of a line come together
 * before two lines do.
 */
function joinClosest(bounds: Bounds[]): Bounds[] {
  let regions = bounds;
  while (regions.length > MAX_REGIONS) {
    const pairs = regions.flatMap((a, index) =>
      regions.slice(index + 1).map((b) => ({ a, b, joined: join(a, b) })),
    );
    const closest = minBy(
      pairs,
      ({ a, b, joined }) => getArea(joined) - getArea(a) - getArea(b),
    );
    invariant(closest, "Regions over the limit should make a pair");
    const { a, b, joined } = closest;
    regions = [
      joined,
      ...regions.filter((region) => region !== a && region !== b),
    ];
  }
  return regions;
}

/**
 * Where a mask changed: at most `MAX_REGIONS` rectangles, top to bottom, that
 * together hold every changed pixel.
 */
export function getChangedRegions(
  alpha: Uint8Array,
  { width, height }: { width: number; height: number },
): Rect[] {
  let grid = buildGrid(alpha, width, height);
  let bounds = getConnectedBounds(grid);
  while (bounds.length > MAX_JOINED_PAIRWISE) {
    grid = coarsen(grid);
    bounds = getConnectedBounds(grid);
  }
  return joinClosest(bounds)
    .map(({ left, top, right, bottom }) => ({
      x: left,
      y: top,
      width: right - left + 1,
      height: bottom - top + 1,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * The regions of a diff mask, an image that is transparent where nothing
 * changed. The areas of `hidden` are left out.
 */
export async function getMaskRegions(
  mask: Uint8Array,
  hidden: Rect[],
): Promise<Rect[]> {
  const { data, info } = await sharp(mask, { limitInputPixels: false })
    .ensureAlpha()
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (const rect of hidden) {
    const right = Math.min(rect.x + rect.width, info.width);
    const bottom = Math.min(rect.y + rect.height, info.height);
    for (let y = rect.y; y < bottom; y++) {
      data.fill(0, y * info.width + rect.x, y * info.width + right);
    }
  }
  return getChangedRegions(data, info);
}
