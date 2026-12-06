import { CombinedGraphQLErrors } from "@apollo/client";

import { checkIsNetworkError } from "./network-error";

/**
 * What each engine throws when a lazy route's chunk fails to load, usually
 * because a deploy removed it.
 */
const CHUNK_LOAD_ERROR_MESSAGES = [
  // Blink
  /Failed to fetch dynamically imported module/,
  // Gecko
  /error loading dynamically imported module/,
  // WebKit
  /Importing a module script failed\./,
];

const RELOAD_PARAM = "reload";

/** Time for the reloaded page to load and fail again. */
const RELOAD_WINDOW_MS = 10_000;

/**
 * Check if the server rejected an operation its schema no longer matches: a
 * page loaded before a deploy that removed a field it queries. Operation
 * limits fail validation too, and a reload sends the same operation again.
 */
function checkIsStaleSchemaError(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.length > 0 &&
    error.errors.every(
      (error) =>
        error.extensions?.["code"] === "GRAPHQL_VALIDATION_FAILED" &&
        error.extensions["argosErrorCode"] === undefined,
    )
  );
}

/**
 * Check if a reload can fix the error: a chunk or a query from a previous
 * deploy, or a request lost by the network.
 */
export function checkIsReloadableError(error: unknown): boolean {
  if (checkIsNetworkError(error) || checkIsStaleSchemaError(error)) {
    return true;
  }
  return (
    error instanceof Error &&
    CHUNK_LOAD_ERROR_MESSAGES.some((regex) => regex.test(error.message))
  );
}

/**
 * The URL to reload the page with, marked so {@link checkHasJustReloaded} can
 * tell that the reload did not help.
 */
export function getReloadURL(href: string, now: number): URL {
  const url = new URL(href);
  url.searchParams.set(RELOAD_PARAM, String(now));
  return url;
}

/**
 * Check if the page comes from a {@link getReloadURL} reload that happened less
 * than {@link RELOAD_WINDOW_MS} ago.
 */
export function checkHasJustReloaded(url: URL, now: number): boolean {
  const reloadedAt = Number(url.searchParams.get(RELOAD_PARAM));
  return reloadedAt > 0 && now - reloadedAt < RELOAD_WINDOW_MS;
}
