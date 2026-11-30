import { checkIsOctokitServerError } from "@/github/error";
import { isHttp2GoAwayCode0Error } from "@/util/error";

/**
 * Check if an error is part of normal operation, with nothing for us to fix.
 * It is logged at info level instead of being reported as a Sentry issue.
 */
export function isExpectedError(error: unknown): error is Error {
  if (!(error instanceof Error)) {
    return false;
  }

  // A client error (4xx). Except 413 "Payload Too Large": we always want to be
  // notified when a request body exceeds the configured limit.
  if (
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500 &&
    error.statusCode !== 413
  ) {
    return true;
  }

  // GitHub still failing after the client's retries: an outage on their side.
  if (checkIsOctokitServerError(error)) {
    return true;
  }

  // GitHub can return random "GOAWAY"
  return isHttp2GoAwayCode0Error(error);
}
