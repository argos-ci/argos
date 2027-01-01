import type { Server } from "node:http";
import {
  createSourceEventStream,
  executeSubscriptionEvent,
  mapSourceToResponseEvent,
  parse,
  specifiedRules,
  validate,
  validateSubscriptionArgs,
  type ExecutionArgs,
  type ExecutionResult,
  type GraphQLError,
} from "graphql";
import { useServer } from "graphql-ws/use/ws";
import { WebSocketServer } from "ws";

import config from "@/config";
import parentLogger from "@/logger";

import { getWebSocketContext } from "./context";
import { formatError, getUnexpectedError } from "./format-error";
import { createLoaders } from "./loaders";
import {
  operationParseOptions,
  OperationLimitsRule,
  SubscriptionsOnlyRule,
} from "./operation-limits";
import { schema } from "./schema";

const logger = parentLogger.child({ module: "graphql-ws" });

const validationRules = [
  ...specifiedRules,
  OperationLimitsRule,
  SubscriptionsOnlyRule,
];

/**
 * Only accept WebSocket upgrades coming from our own app. The session cookie is
 * sent automatically on the upgrade request and — unlike the HTTP transport — a
 * WebSocket handshake cannot carry our CSRF header, so we guard against
 * cross-site WebSocket hijacking by validating the Origin against the
 * configured public URL and wildcard domains.
 */
function isAllowedOrigin(origin: string | undefined): boolean {
  // Non-browser clients omit Origin and are not subject to cross-site
  // hijacking (they carry no ambient cookies); browsers always send it.
  if (!origin) {
    return true;
  }
  // Compare on hostname (not host) so the port the app runs on — e.g. the Vite
  // dev server proxying to the backend — does not cause a false rejection.
  let hostname: string;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return false;
  }
  if (hostname === new URL(config.get("server.url")).hostname) {
    return true;
  }
  return config
    .get("server.wildcardDomains")
    .some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

/**
 * graphql's `subscribe`, except that each event executes with loaders of its
 * own. graphql executes every event with the subscription's context, so its
 * loaders would serve the first event's reads for as long as the subscription
 * lives.
 */
async function subscribe(
  args: ExecutionArgs,
): Promise<AsyncGenerator<ExecutionResult> | ExecutionResult> {
  const subscriptionArgs = validateSubscriptionArgs(args);
  if (!("schema" in subscriptionArgs)) {
    return { errors: subscriptionArgs };
  }
  const stream = await createSourceEventStream(subscriptionArgs);
  if (!(Symbol.asyncIterator in stream)) {
    return stream;
  }
  return mapSourceToResponseEvent(subscriptionArgs, stream, (eventArgs) =>
    executeSubscriptionEvent({
      ...eventArgs,
      contextValue: Object.assign({}, eventArgs.contextValue, {
        loaders: createLoaders(),
      }),
    }),
  );
}

/** Apollo formats and reports the errors of the HTTP transport alone. */
function formatErrors(errors: readonly GraphQLError[]) {
  return errors.map((error) => {
    const unexpected = getUnexpectedError(error);
    if (unexpected) {
      logger.error({ error: unexpected }, error.message);
    }
    return formatError(error.toJSON(), error);
  });
}

/**
 * Attach a graphql-ws WebSocket server to the HTTP server so GraphQL
 * subscriptions are served over `/graphql` — the same path as queries and
 * mutations, since WebSocket upgrades and plain HTTP requests do not collide.
 */
export function createGraphQLWebSocketServer(httpServer: Server): void {
  const wsServer = new WebSocketServer({
    server: httpServer,
    path: "/graphql",
  });

  useServer(
    {
      schema,
      parse: (source) => parse(source, operationParseOptions),
      validate: (operationSchema, document) =>
        validate(operationSchema, document, validationRules),
      context: (ctx) => getWebSocketContext(ctx.extra.request),
      subscribe,
      onNext: (_ctx, _id, _payload, _args, { data, errors }) =>
        errors
          ? {
              ...(data !== undefined && { data }),
              errors: formatErrors(errors),
            }
          : undefined,
      onError: (_ctx, _id, _payload, errors) => formatErrors(errors),
      onConnect: (ctx) => {
        const { origin } = ctx.extra.request.headers;
        if (!isAllowedOrigin(origin)) {
          logger.warn(
            { origin },
            "Rejected WebSocket connection from disallowed origin",
          );
          return false;
        }
        return true;
      },
    },
    wsServer,
  );
}
