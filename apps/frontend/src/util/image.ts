import pRetry from "p-retry";

/**
 * S3 sends CORS headers only to a request carrying an `Origin`, so the copy the
 * browser cached from an `<img>` load fails a `fetch`. The CDN sends them on
 * every response.
 */
export function checkIsS3Url(url: string) {
  return new URL(url).hostname.endsWith(".amazonaws.com");
}

/**
 * Fetches an image from a URL.
 * Retries the request if it fails.
 */
export function fetchImage(url: string) {
  return pRetry(
    async () =>
      fetch(
        url,
        checkIsS3Url(url) ? { headers: { "Cache-control": "no-cache" } } : {},
      ),
    { retries: 3 },
  );
}
