import { useEffect, useMemo, useState } from "react";

import { getChangesDetectionUrl } from "@/containers/Build/ChangesOverlay";
import { getOriginalImageUrl } from "@/ui/CdnPicture";
import { checkIsConnectionFastEnough } from "@/util/connection";
import { cancelIdle, requestIdle } from "@/util/idle";
import { checkIsS3Url } from "@/util/image";

import { useBuildDiffState, useSearchModeState } from "./BuildDiffState";
import { useBuildParams } from "./BuildParams";
import { useBuildReviewState } from "./BuildReviewState";
import {
  getDiffImages,
  getDiffsToPrefetch,
  type DiffImage,
} from "./image-prefetch";

/** How many diffs ahead of the reviewer get their images fetched. */
const DIFF_LIMIT = 20;

const MAX_IN_FLIGHT = 3;

/**
 * A request made the way the detail view makes it: an `<img>` (`image`), a CSS
 * mask, which is a CORS image request (`cors-image`), or the detector's
 * `fetch`. A cached copy is only reused by a request of the same kind: the
 * memory cache keys images by CORS mode, and an answer that varies on
 * `Accept` matches only the `Accept` each kind sends.
 */
type ImageRequest = { url: string; as: "image" | "cors-image" | "fetch" };

function getRequestKey(request: ImageRequest): string {
  return `${request.as} ${request.url}`;
}

function getImageRequests(image: DiffImage): ImageRequest[] {
  switch (image.type) {
    case "screenshot":
      return [{ url: getOriginalImageUrl(image.url), as: "image" }];
    case "mask": {
      const detectionUrl = getChangesDetectionUrl(image.url);
      return [
        { url: image.url, as: "cors-image" },
        // The detector reads S3 past the cache.
        ...(checkIsS3Url(detectionUrl)
          ? []
          : [{ url: detectionUrl, as: "fetch" as const }]),
      ];
    }
  }
}

/** Resolves once the image has loaded or failed, or the signal aborts. */
function loadImage(
  url: string,
  options: {
    priority: "low" | "auto";
    crossOrigin?: boolean;
    signal: AbortSignal;
  },
): Promise<void> {
  const { priority, crossOrigin, signal } = options;
  return new Promise((resolve) => {
    const image = new Image();
    image.fetchPriority = priority;
    if (crossOrigin) {
      image.crossOrigin = "anonymous";
    }
    const settle = () => {
      signal.removeEventListener("abort", abort);
      resolve();
    };
    const abort = () => {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
      resolve();
    };
    image.onload = settle;
    image.onerror = settle;
    signal.addEventListener("abort", abort, { once: true });
    image.src = url;
  });
}

async function fetchToCache(url: string, signal: AbortSignal): Promise<void> {
  try {
    const response = await fetch(url, { priority: "low", signal });
    // The cache only keeps a response whose body was read to the end.
    await response.body?.pipeTo(new WritableStream(), { signal });
  } catch {
    // The detail view makes the request again when it needs it.
  }
}

function prefetch(request: ImageRequest, signal: AbortSignal): Promise<void> {
  return request.as === "fetch"
    ? fetchToCache(request.url, signal)
    : loadImage(request.url, {
        priority: "low",
        crossOrigin: request.as === "cors-image",
        signal,
      });
}

/**
 * Fetches images a few at a time, each once, and only while resumed.
 */
class PrefetchQueue {
  #pending: ImageRequest[] = [];
  #seen = new Set<string>();
  #inFlight = 0;
  #paused = true;
  /** Null while stopped. */
  #controller: AbortController | null = null;

  start() {
    this.#controller = new AbortController();
    this.#pump();
  }

  /** Abandons everything, in flight included. */
  stop() {
    this.#pending = [];
    this.#controller?.abort();
    this.#controller = null;
  }

  /** Replaces what is left to fetch, in the order to fetch it. */
  plan(requests: ImageRequest[]) {
    this.#pending = requests.filter(
      (request) => !this.#seen.has(getRequestKey(request)),
    );
    this.#pump();
  }

  /** Never fetches these: the page loads them itself. */
  skip(requests: ImageRequest[]) {
    for (const request of requests) {
      this.#seen.add(getRequestKey(request));
    }
  }

  pause() {
    this.#paused = true;
  }

  resume() {
    this.#paused = false;
    this.#pump();
  }

  #pump() {
    if (!this.#controller) {
      return;
    }
    const { signal } = this.#controller;
    while (!this.#paused && this.#inFlight < MAX_IN_FLIGHT) {
      const request = this.#pending.shift();
      if (!request) {
        return;
      }
      const key = getRequestKey(request);
      if (this.#seen.has(key)) {
        continue;
      }
      this.#seen.add(key);
      this.#inFlight++;
      void prefetch(request, signal).then(() => {
        this.#inFlight--;
        this.#pump();
      });
    }
  }
}

/**
 * Fetches the images of the diffs the reviewer will open next, so moving to
 * one paints it from the browser cache.
 */
export function BuildImagePrefetcher() {
  // Screenshots weigh megabytes.
  const [worthwhile] = useState(() => checkIsConnectionFastEnough("4g"));
  return worthwhile ? <Prefetcher /> : null;
}

function Prefetcher() {
  const { diffs, activeDiff, isStackCollapsed, isSubsetBuild } =
    useBuildDiffState();
  const { searchMode } = useSearchModeState();
  const reviewStatuses = useBuildReviewState()?.diffStatuses;
  const hasDiffParam = Boolean(useBuildParams()?.diffId);
  const [queue] = useState(() => new PrefetchQueue());

  useEffect(() => {
    queue.start();
    return () => queue.stop();
  }, [queue]);

  // Holds the queue back until the diff on screen has its screenshots, then
  // waits for an idle moment. Runs before the plan is handed over, so a new
  // plan never starts while the diff it follows is loading. An `Image` of a URL
  // a rendered `<img>` is already loading shares its request.
  const waitingForActiveDiff = hasDiffParam && !activeDiff;
  useEffect(() => {
    queue.pause();
    if (waitingForActiveDiff) {
      return undefined;
    }
    const activeRequests = activeDiff
      ? getDiffImages(activeDiff).flatMap(getImageRequests)
      : [];
    queue.skip(activeRequests);
    const controller = new AbortController();
    let idleHandle: number | undefined;
    void Promise.all(
      activeRequests
        .filter((request) => request.as === "image")
        .map((request) =>
          loadImage(request.url, {
            priority: "auto",
            signal: controller.signal,
          }),
        ),
    ).then(() => {
      if (!controller.signal.aborted) {
        idleHandle = requestIdle(() => queue.resume());
      }
    });
    return () => {
      controller.abort();
      if (idleHandle !== undefined) {
        cancelIdle(idleHandle);
      }
    };
  }, [queue, activeDiff, waitingForActiveDiff]);

  const requests = useMemo(() => {
    return getDiffsToPrefetch(diffs, {
      activeDiff,
      reviewStatuses: reviewStatuses ?? {},
      isSubsetBuild,
      // Search lists every diff of a stack on its own.
      checkIsStackCollapsed: (group) => !searchMode && isStackCollapsed(group),
      limit: DIFF_LIMIT,
    })
      .flatMap(getDiffImages)
      .flatMap(getImageRequests);
  }, [
    diffs,
    activeDiff,
    reviewStatuses,
    isSubsetBuild,
    searchMode,
    isStackCollapsed,
  ]);

  useEffect(() => {
    queue.plan(requests);
  }, [queue, requests]);

  return null;
}
