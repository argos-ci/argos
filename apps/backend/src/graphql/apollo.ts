import {
  ApolloServer,
  ApolloServerPlugin,
  type BaseContext,
} from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";
import * as Sentry from "@sentry/node";
import { RequestHandler } from "express";

import logger from "@/logger";
import { HTTPError } from "@/util/error";

import { getContext, type Context } from "./context";
import { formatError, getUnexpectedError } from "./format-error";
import { operationParseOptions, OperationLimitsRule } from "./operation-limits";
import { schema } from "./schema";

const apolloSentryPlugin: ApolloServerPlugin<Context> = {
  // `didEncounterErrors` is not called for these.
  contextCreationDidFail: async ({ error }) => {
    logger.error({ error }, "GraphQL context creation failed");
  },
  requestDidStart: async () => {
    return {
      didEncounterErrors: async (ctx) => {
        for (const error of ctx.errors) {
          if (
            error.originalError instanceof HTTPError &&
            error.originalError.code
          ) {
            error.extensions["argosErrorCode"] = error.originalError.code;
          }

          const code = error.extensions?.["code"];

          // Ignore some errors
          if (
            code === "FORBIDDEN" ||
            code === "NOT_FOUND" ||
            code === "BAD_USER_INPUT" ||
            code === "UNAUTHENTICATED"
          ) {
            continue;
          }

          Sentry.withScope((scope) => {
            if (ctx.contextValue.auth) {
              scope.setUser({
                id: ctx.contextValue.auth.account.id,
                username: ctx.contextValue.auth.account.slug,
                ...(ctx.contextValue.auth.user.email
                  ? { email: ctx.contextValue.auth.user.email }
                  : {}),
              });
            }

            // Logged inside the scope, so Sentry Logs name the user who sent
            // the query.
            if (!error.path || error.name !== "GraphQLError") {
              logger.info(
                { operationName: ctx.operationName },
                `GraphQLWrongQuery: ${error.message}`,
              );
              return;
            }

            scope.setTag("graphql", "exec_error");
            scope.setExtras({
              operationName: ctx.operationName,
              variables: ctx.request.variables,
              source: error.source && error.source.body,
              positions: error.positions,
              path: error.path,
            });
            Sentry.captureException(error);
            const unexpected = getUnexpectedError(error);
            if (unexpected) {
              logger.error(
                {
                  error: unexpected,
                  operationName: ctx.operationName,
                  reportToSentry: false, // Captured above, with the query
                },
                error.message,
              );
            }
          });
        }
      },
    };
  },
};

/**
 * Lets an operation finish when its client disconnects. The Express
 * integration aborts it, which would drop a mutation sent right before its tab
 * is closed.
 */
const ignoreDisconnectPlugin: ApolloServerPlugin<Context> = {
  requestDidStart: async ({ request }) => {
    delete request.http?.signal;
  },
};

export const apolloServer = new ApolloServer<Context>({
  schema,
  formatError,
  plugins: [ignoreDisconnectPlugin, apolloSentryPlugin],
  validationOptions: { hideSuggestions: true },
  parseOptions: operationParseOptions,
  validationRules: [OperationLimitsRule],
});

const startedServers = new WeakMap<object, Promise<void>>();

/**
 * Start a server on the first call only. Apollo throws on a second `start()`,
 * and tests mount the server in many apps within one process.
 */
export function startApolloServer<C extends BaseContext>(
  server: ApolloServer<C>,
): Promise<void> {
  let started = startedServers.get(server);
  if (!started) {
    started = server.start();
    startedServers.set(server, started);
  }
  return started;
}

export const createApolloMiddleware = (): RequestHandler =>
  expressMiddleware(apolloServer, {
    context: async ({ req, res }) => getContext(req, res),
  });
