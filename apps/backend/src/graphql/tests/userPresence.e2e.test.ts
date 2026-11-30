import { createServer } from "node:http";
import { invariant } from "@argos/util/invariant";
import { createClient, type Client } from "graphql-ws";
import { test as base, describe, expect, vi } from "vitest";
import WebSocket from "ws";

import { getPresence, touchPresence } from "@/auth/presence";
import { publishUserPresenceChanged } from "@/auth/presenceEvents";
import { createSession } from "@/auth/session";
import { SESSION_COOKIE_NAME } from "@/auth/session-cookie";
import type { Account } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { createGraphQLWebSocketServer } from "../ws";

const USER_PRESENCE_CHANGED = `
  subscription UserCard_userPresenceChanged($userId: ID!) {
    userPresenceChanged(userId: $userId) {
      user {
        id
        lastSeenAt
        timezone
      }
    }
  }
`;

type UserAccount = Account & { userId: string };

type Fixtures = {
  port: number;
  accounts: { viewer: UserAccount; target: UserAccount; outsider: UserAccount };
};

async function createUserAccount(): Promise<UserAccount> {
  const account = await factory.UserAccount.create();
  const { userId } = account;
  invariant(userId, "user account has no userId");
  return Object.assign(account, { userId });
}

const test = base.extend<Fixtures>({
  port: async ({}, use) => {
    const server = createServer();
    createGraphQLWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    invariant(address && typeof address === "object");
    await use(address.port);
    await new Promise((resolve) => server.close(resolve));
  },
  accounts: async ({}, use) => {
    await setupDatabase();
    // Created first so that user accounts get an id other than their user id.
    const teamAccount = await factory.TeamAccount.create();
    const { teamId } = teamAccount;
    invariant(teamId, "team account has no teamId");
    const viewer = await createUserAccount();
    const target = await createUserAccount();
    const outsider = await createUserAccount();
    await factory.TeamUser.createMany(2, [
      { teamId, userId: viewer.userId },
      { teamId, userId: target.userId },
    ]);
    await use({ viewer, target, outsider });
  },
});

async function connectAs(port: number, account: UserAccount): Promise<Client> {
  const { rawToken } = await createSession({
    userId: account.userId,
    method: "email",
  });
  const cookie = `${SESSION_COOKIE_NAME}=${rawToken}`;
  return createClient({
    url: `ws://localhost:${port}/graphql`,
    webSocketImpl: class extends WebSocket {
      constructor(address: string | URL, protocols?: string | string[]) {
        super(address, protocols, { headers: { cookie } });
      }
    },
    retryAttempts: 0,
  });
}

describe("GraphQL userPresenceChanged subscription", () => {
  test("streams a teammate's current presence, addressed by their User id", async ({
    port,
    accounts: { viewer, target },
  }) => {
    expect(target.id).not.toBe(target.userId);
    const client = await connectAs(port, viewer);
    const results: unknown[] = [];
    client.subscribe(
      { query: USER_PRESENCE_CHANGED, variables: { userId: target.id } },
      {
        next: (result) => results.push(result),
        error: (error) => results.push(error),
        complete: () => {},
      },
    );

    try {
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
                    id: target.id,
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
    } finally {
      await client.dispose();
    }
  });

  test("refuses someone who shares no team with the user", async ({
    port,
    accounts: { outsider, target },
  }) => {
    const client = await connectAs(port, outsider);
    try {
      const result = await new Promise((resolve, reject) => {
        client.subscribe(
          { query: USER_PRESENCE_CHANGED, variables: { userId: target.id } },
          { next: resolve, error: reject, complete: () => {} },
        );
      });
      expect(result).toEqual({
        errors: [
          expect.objectContaining({
            extensions: expect.objectContaining({ code: "FORBIDDEN" }),
          }),
        ],
      });
    } finally {
      await client.dispose();
    }
  });
});
