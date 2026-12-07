import { chunk } from "./chunk";

/**
 * Run `batch` on the ids a chunk at a time, until all are done or `deadline`
 * (a timestamp) passes. A batch returns `false` when the time ran out before
 * it was done. Returns whether all are done.
 */
export async function forEachChunk(
  deadline: number,
  ids: string[],
  size: number,
  batch: (ids: string[]) => Promise<boolean | void>,
): Promise<boolean> {
  for (const chunkIds of chunk(ids, size)) {
    if (Date.now() >= deadline || (await batch(chunkIds)) === false) {
      return false;
    }
  }
  return true;
}

/**
 * Run `batch` until it reports nothing is left, or `deadline` passes. Returns
 * whether it finished.
 */
export async function drain(
  deadline: number,
  batch: () => Promise<boolean>,
): Promise<boolean> {
  while (Date.now() < deadline) {
    if (await batch()) {
      return true;
    }
  }
  return false;
}
