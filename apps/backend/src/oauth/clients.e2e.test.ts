import { invariant } from "@argos/util/invariant";
import { MockAgent } from "undici";
import { test as base, describe, expect } from "vitest";

import { OAuthClient, OAuthGrant, type User } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import {
  createDynamicClient,
  purgeAbandonedClients,
  resolveConsentClient,
} from "./clients";

const NOW = new Date("2026-06-02T12:00:00.000Z");
const TWO_DAYS_AGO = "2026-05-31T12:00:00.000Z";
const AN_HOUR_AGO = "2026-06-02T11:00:00.000Z";

/** A client registered through Dynamic Client Registration at `date`. */
async function registerClient(date: string) {
  const { client } = await createDynamicClient({
    clientName: "Some MCP client",
    redirectUris: ["https://mcp-client.example/callback"],
  });
  // Through Knex: the model stamps `updatedAt` on every patch.
  await OAuthClient.knexQuery()
    .where({ id: client.id })
    .update({ createdAt: date, updatedAt: date });
  return client;
}

async function exists(client: OAuthClient) {
  return (await OAuthClient.query().findById(client.id)) !== undefined;
}

const test = base.extend<{ user: User }>({
  user: async ({}, use) => {
    await setupDatabase();
    await use(await factory.User.create());
  },
});

/**
 * Grants cascade off their client, so a client purged by mistake takes every
 * connection made through it down at once, with nothing left to restore.
 */
describe("purgeAbandonedClients", () => {
  test("deletes a registration nobody authorized within a day", async ({
    user: _user,
  }) => {
    const client = await registerClient(TWO_DAYS_AGO);

    await expect(purgeAbandonedClients(NOW)).resolves.toBe(1);
    expect(await exists(client)).toBe(false);
  });

  test("keeps a client someone authorized, even once revoked", async ({
    user,
  }) => {
    const client = await registerClient(TWO_DAYS_AGO);
    await OAuthGrant.query().insert({
      userId: user.id,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: AN_HOUR_AGO,
    });

    await expect(purgeAbandonedClients(NOW)).resolves.toBe(0);
    expect(await exists(client)).toBe(true);
  });

  test("keeps a client whose metadata document was read within a day", async ({
    user: _user,
  }) => {
    const client = await registerClient(TWO_DAYS_AGO);
    await OAuthClient.knexQuery()
      .where({ id: client.id })
      .update({ updatedAt: AN_HOUR_AGO });

    await expect(purgeAbandonedClients(NOW)).resolves.toBe(0);
    expect(await exists(client)).toBe(true);
  });

  test("gives a new registration its day", async ({ user: _user }) => {
    const client = await registerClient(AN_HOUR_AGO);

    await expect(purgeAbandonedClients(NOW)).resolves.toBe(0);
    expect(await exists(client)).toBe(true);
  });

  // First-party clients are seeded, not registered: one nobody has used yet is
  // still the product's own.
  test("never deletes a first-party client", async ({ user: _user }) => {
    const client = await registerClient(TWO_DAYS_AGO);
    await OAuthClient.knexQuery()
      .where({ id: client.id })
      .update({ isFirstParty: true });

    await expect(purgeAbandonedClients(NOW)).resolves.toBe(0);
    expect(await exists(client)).toBe(true);
  });
});

const METADATA_URL = "https://app.example.com/oauth/client.json";

/** A host that publishes `METADATA_URL` once: reading it again fails. */
function publishOnce(metadata: { name: string; redirectUri: string }) {
  const dispatcher = new MockAgent();
  dispatcher.disableNetConnect();
  dispatcher
    .get(new URL(METADATA_URL).origin)
    .intercept({ path: new URL(METADATA_URL).pathname })
    .reply(
      200,
      {
        client_id: METADATA_URL,
        client_name: metadata.name,
        redirect_uris: [metadata.redirectUri],
      },
      { headers: { "content-type": "application/json" } },
    );
  return dispatcher;
}

describe("resolveConsentClient", () => {
  test("reads the metadata document once, until its copy expires", async ({
    user,
  }) => {
    const first = publishOnce({
      name: "Example",
      redirectUri: "https://app.example.com/old",
    });
    const client = await resolveConsentClient(METADATA_URL, first);
    invariant(client, "The document did not make a client");
    expect(client).toMatchObject({
      clientId: METADATA_URL,
      clientName: "Example",
      redirectUris: ["https://app.example.com/old"],
      tokenEndpointAuthMethod: "none",
      verified: false,
    });
    await expect(
      resolveConsentClient(METADATA_URL, first),
    ).resolves.toMatchObject({ id: client.id });

    const grant = await OAuthGrant.query().insertAndFetch({
      userId: user.id,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthClient.query().patch({ metadataExpiresAt: AN_HOUR_AGO });

    // The host is down: consent stops, and the stored client stays.
    await expect(resolveConsentClient(METADATA_URL, first)).rejects.toThrow(
      "Argos could not reach app.example.com",
    );
    await expect(OAuthClient.query().resultSize()).resolves.toBe(1);

    // Updated in place, so the connections made through it survive.
    await expect(
      resolveConsentClient(
        METADATA_URL,
        publishOnce({
          name: "Renamed",
          redirectUri: "https://app.example.com/new",
        }),
      ),
    ).resolves.toMatchObject({
      id: client.id,
      clientName: "Renamed",
      redirectUris: ["https://app.example.com/new"],
    });
    await expect(OAuthGrant.query().findById(grant.id)).resolves.toBeDefined();
  });

  test("does not look for a document behind a registered client", async ({
    user: _user,
  }) => {
    const client = await registerClient(AN_HOUR_AGO);
    await expect(resolveConsentClient(client.clientId)).resolves.toMatchObject({
      id: client.id,
    });
    await expect(resolveConsentClient("oc_unknown")).resolves.toBeNull();
  });
});
