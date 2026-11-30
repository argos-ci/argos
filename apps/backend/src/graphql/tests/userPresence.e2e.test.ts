import { createServer } from "node:http";
import { invariant } from "@argos/util/invariant";
import { createClient, type Client } from "graphql-ws";
import { test as base, describe, expect, vi } from "vitest";
import WebSocket from "ws";

import { getPresence, touchPresence } from "@/auth/presence";
import { publishUserPresenceChanged } from "@/auth/presenceEvents";
import { createSession } from "@/auth/session";
import { SESSION_COOKIE_NAME } from "@/auth/session-cookie";
import { factory, setupDatabase } from "@/database/testing";

import { createGraphQLWebSocketServer } from "../ws";

const USER_PRESENCE_CHANGED = `
  subscription UserCard_userPresenceChanged($userAccountId: ID!) {
    userPresenceChanged(userAccountId: $userAccountId) {
      user {
        id
        lastSeenAt
        timezone
      }
    }
  }
`;

type TestUser = { accountId: string; userId: string };

type Fixtures = {
  users: { viewer: TestUser; target: TestUser; outsider: TestUser };
  connect: (user: TestUser) => Promise<Client>;
};

async function createUser(): Promise<TestUser> {
  const account = await factory.UserAccount.create();
  invariant(account.userId, "user account has no userId");
  return { accountId: account.id, userId: account.userId };
}

const test = base.extend<Fixtures>({
  users: async ({}, use) => {
    await setupDatabase();
    // Created first so that user accounts get an id other than their user id.
    const teamAccount = await factory.TeamAccount.create();
    const { teamId } = teamAccount;
    invariant(teamId, "team account has no teamId");
    const viewer = await createUser();
    const target = await createUser();
    const outsider = await createUser();
    await factory.TeamUser.createMany(2, [
      { teamId, userId: viewer.userId },
      { teamId, userId: target.userId },
    ]);
    await use({ viewer, target, outsider });
  },
  connect: async ({}, use) => {
    const server = createServer();
    createGraphQLWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    invariant(address && typeof address === "object");
    const clients: Client[] = [];
    await use(async (user) => {
      const { rawToken } = await createSession({
        userId: user.userId,
        method: "email",
      });
      const cookie = `${SESSION_COOKIE_NAME}=${rawToken}`;
      const client = createClient({
        url: `ws://localhost:${address.port}/graphql`,
        webSocketImpl: class extends WebSocket {
          constructor(address: string | URL, protocols?: string | string[]) {
            super(address, protocols, { headers: { cookie } });
          }
        },
        retryAttempts: 0,
      });
      clients.push(client);
      return client;
    });
    await Promise.all(clients.map((client) => client.dispose()));
    await new Promise((resolve) => server.close(resolve));
  },
});

describe("GraphQL userPresenceChanged subscription", () => {
  test("streams a teammate's current presence", async ({
    users: { viewer, target },
    connect,
  }) => {
    expect(target.accountId).not.toBe(target.userId);
    const client = await connect(viewer);
    const results: unknown[] = [];
    client.subscribe(
      {
        query: USER_PRESENCE_CHANGED,
        variables: { userAccountId: target.accountId },
      },
      {
        next: (result) => results.push(result),
        error: (error) => results.push(error),
        complete: () => {},
      },
    );

    for (const timezone of ["Europe/Paris", "America/New_York"]) {
      await touchPresence({ userId: target.userId, timezone });
      const presence = await getPresence(target.userId);
      invariant(presence, "presence was not stored");
      // The stream only starts once Redis has registered the subscriber,
      // which the client cannot observe: publish until an event lands.
      await vi.waitFor(
        async () => {
          await publishUserPresenceChanged({ userId: target.userId });
          expect(results.at(-1)).toEqual({
            data: {
              userPresenceChanged: {
                user: {
                  id: target.accountId,
                  lastSeenAt: presence.lastSeenAt,
                  timezone,
                },
              },
            },
          });
        },
        { timeout: 5000, interval: 50 },
      );
    }
  });

  test("refuses someone who shares no team with the user", async ({
    users: { outsider, target },
    connect,
  }) => {
    const client = await connect(outsider);
    const { value } = await client
      .iterate({
        query: USER_PRESENCE_CHANGED,
        variables: { userAccountId: target.accountId },
      })
      .next();
    expect(value).toEqual({
      errors: [
        expect.objectContaining({
          extensions: expect.objectContaining({ code: "FORBIDDEN" }),
        }),
      ],
    });
  });
});
