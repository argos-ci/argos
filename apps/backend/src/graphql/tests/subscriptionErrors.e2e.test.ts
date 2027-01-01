import { createServer } from "node:http";
import { invariant } from "@argos/util/invariant";
import { createClient } from "graphql-ws";
import { afterEach, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { Build } from "@/database/models/Build";

import { createGraphQLWebSocketServer } from "../ws";

afterEach(() => {
  vi.restoreAllMocks();
});

it("hides the message of an unexpected error from a subscription", async () => {
  vi.spyOn(Build, "query").mockImplementation(() => {
    throw new Error("connect ECONNREFUSED 10.0.0.1:5432");
  });
  const server = createServer();
  createGraphQLWebSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  invariant(address && typeof address === "object");
  const client = createClient({
    url: `ws://localhost:${address.port}/graphql`,
    webSocketImpl: WebSocket,
    retryAttempts: 0,
  });

  try {
    const result = await new Promise((resolve, reject) => {
      client.subscribe(
        {
          query: `subscription { buildCommentChanged(buildId: "1") { __typename } }`,
        },
        { next: resolve, error: reject, complete: () => {} },
      );
    });
    expect(result).toMatchObject({
      errors: [{ message: "Something went wrong. Try again." }],
    });
  } finally {
    await client.dispose();
    await new Promise((resolve) => server.close(resolve));
  }
});
