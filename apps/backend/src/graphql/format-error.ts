import { GraphQLError, type GraphQLFormattedError } from "graphql";

import { getErrorStatusCode } from "@/util/error";

/**
 * What was thrown, when its message is not written for the client. Null for an
 * invalid operation, an error of `./util` and a 4xx.
 */
export function getUnexpectedError(error: unknown): unknown {
  const thrown = error instanceof GraphQLError ? error.originalError : error;
  return thrown &&
    !(thrown instanceof GraphQLError) &&
    getErrorStatusCode(thrown) >= 500
    ? thrown
    : null;
}

export function formatError(
  formattedError: GraphQLFormattedError,
  error: unknown,
): GraphQLFormattedError {
  return getUnexpectedError(error)
    ? { ...formattedError, message: "Something went wrong. Try again." }
    : formattedError;
}
