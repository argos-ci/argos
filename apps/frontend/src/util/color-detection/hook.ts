import { useEffect, useMemo, useState } from "react";

import type { MessageData, MessageInput, Rect } from "./types";
// Inlined rather than emitted as its own chunk: a worker's top-level script has
// to be same-origin, whatever CORS allows, and in production the rest of the
// build is served from the asset CDN. `?worker&inline` bundles the worker with
// its imports and constructs it from a blob URL, which is same-origin by
// construction — so this keeps working wherever the assets live.
import ColorDetectionWorker from "./worker?worker&inline";

/**
 * State of the colored rects detection.
 * `rects` is `null` when the detection is not possible (unsupported browser
 * or unsupported image format).
 */
export type ColoredRectsState =
  | { loading: true; rects: null }
  | { loading: false; rects: Rect[] | null };

const LOADING_STATE = {
  loading: true,
  rects: null,
} satisfies ColoredRectsState;

/** Most detections kept: a few per snapshot a reviewer has opened. */
const MAX_DETECTED = 50;

/**
 * Detections that finished, by input. Turning layout shifts on and off swaps
 * one mask for another and back: answered from here, the changed areas show
 * at once instead of being detected again.
 */
const detected = new Map<string, Rect[]>();

function remember(key: string, rects: Rect[]) {
  detected.delete(key);
  detected.set(key, rects);
  const oldest = detected.keys().next();
  if (detected.size > MAX_DETECTED && !oldest.done) {
    detected.delete(oldest.value);
  }
}

/**
 * Detects colored areas in the image provided by the URL.
 */
export function useColoredRects(input: {
  url: string;
  blockSize: number;
  /** Areas of the image to treat as uncolored. */
  exclude?: ReadonlyArray<Rect> | undefined;
}): ColoredRectsState {
  const { url, blockSize, exclude } = input;
  // Compared by value: a refetched diff hands back the same areas in a new
  // array, which must not restart the detection.
  const key = useMemo(
    () => JSON.stringify({ url, blockSize, exclude: exclude ?? [] }),
    [url, blockSize, exclude],
  );
  const [result, setResult] = useState<{
    key: string;
    rects: Rect[] | null;
  } | null>(null);
  useEffect(() => {
    if (detected.has(key)) {
      return undefined;
    }
    const worker = new ColorDetectionWorker();
    worker.addEventListener("message", (event: MessageEvent<MessageData>) => {
      if (event.data) {
        remember(key, event.data);
      }
      setResult({ key, rects: event.data });
    });
    worker.addEventListener("error", (event) => {
      console.error(event.message);
      setResult({ key, rects: null });
    });
    const message: MessageInput = JSON.parse(key);
    worker.postMessage(message);
    return () => {
      worker.terminate();
    };
  }, [key]);
  const rects = detected.get(key);
  if (rects) {
    return { loading: false, rects };
  }
  if (result?.key === key) {
    return { loading: false, rects: result.rects };
  }
  return LOADING_STATE;
}
