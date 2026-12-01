/**
 * What Blink, WebKit and Gecko throw when `fetch()` gets no response. Sentry's
 * fetch instrumentation rewrites the message on the error itself to add the
 * host: "Failed to fetch (app.argos-ci.com)".
 */
const NETWORK_ERROR_MESSAGE =
  /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)(?: \(.+\))?$/;

/**
 * Check if the error is a request that never got a response: the user's
 * connection dropped, or something on the way blocked it.
 */
export function checkIsNetworkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === "TypeError" &&
    NETWORK_ERROR_MESSAGE.test(error.message)
  );
}
