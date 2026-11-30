import type { Server } from "node:http";
import {
  createSourceEventStream,
  execute,
  parse,
  specifiedRules,
  validate,
  type ExecutionArgs,
  type ExecutionResult,
} from "graphql";
import { useServer } from "graphql-ws/use/ws";
import { WebSocketServer } from "ws";

import config from "@/config";
import parentLogger from "@/logger";

import { getWebSocketContext } from "./context";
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
 * own. graphql 16 executes every event with the subscription's context, so its
 * loaders would serve the first event's reads for as long as the subscription
 * lives. graphql 17 does the same with `perEventContextResolver`, but Apollo
 * Server does not support graphql 17 yet.
 *
 * The events are mapped by a plain iterator that forwards `return()` to the
 * source stream. An async generator would only handle `return()` once the next
 * event arrives, keeping the Redis listener of an ended subscription.
 */
async function subscribe(
  args: ExecutionArgs,
): Promise<AsyncIterableIterator<ExecutionResult> | ExecutionResult> {
  const stream = await createSourceEventStream(args);
  if (!(Symbol.asyncIterator in stream)) {
    return stream;
  }
  const source = stream[Symbol.asyncIterator]();
  const events: AsyncIterableIterator<ExecutionResult> = {
    async next() {
      const event = await source.next();
      if (event.done) {
        return { done: true, value: undefined };
      }
      return {
        done: false,
        value: await execute({
          ...args,
          rootValue: event.value,
          contextValue: Object.assign({}, args.contextValue, {
            loaders: createLoaders(),
          }),
        }),
      };
    },
    async return() {
      await source.return?.();
      return { done: true, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return events;
    },
  };
  return events;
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
