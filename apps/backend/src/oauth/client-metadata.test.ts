import { MockAgent } from "undici";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkIsReadableClientId,
  fetchClientMetadata,
  getCacheSeconds,
} from "./client-metadata";

const CLIENT_ID = "https://app.example.com/oauth/client.json";

const DOCUMENT = {
  client_id: CLIENT_ID,
  client_name: "Example",
  redirect_uris: ["http://localhost/callback"],
};

let agent: MockAgent;

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
});

afterEach(async () => {
  await agent.close();
});

/** What Argos makes of the response a `client_id` answers with. */
function readResponse(input: {
  clientId?: string;
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}) {
  const url = new URL(input.clientId ?? CLIENT_ID);
  agent
    .get(url.origin)
    .intercept({ path: url.pathname })
    .reply(
      input.status ?? 200,
      typeof input.body === "string" ? input.body : JSON.stringify(input.body),
      { headers: { "content-type": "application/json", ...input.headers } },
    );
  return fetchClientMetadata(url.href, agent);
}

describe("checkIsReadableClientId", () => {
  it.each([
    CLIENT_ID,
    "https://app.example.com:8443/client",
    "https://app.example.com/client?v=1",
  ])("accepts %s", (clientId) => {
    expect(checkIsReadableClientId(clientId)).toBe(true);
  });

  it.each([
    "not a url",
    "http://app.example.com/client.json",
    "https://app.example.com",
    "https://app.example.com/",
    "https://user:pass@app.example.com/client.json",
    "https://app.example.com/client.json#fragment",
    "https://app.example.com/client.json#",
    // Not normalized: what is fetched would differ from what is compared.
    "https://app.example.com/a/../client.json",
    "https://app.example.com/%2e%2e/client.json",
    "https://APP.example.com/client.json",
    "https://app.example.com:443/client.json",
    // Not public.
    "https://localhost/client.json",
    "https://127.0.0.1/client.json",
    // Longer than the column.
    `https://app.example.com/${"a".repeat(255)}`,
  ])("refuses %s", (clientId) => {
    expect(checkIsReadableClientId(clientId)).toBe(false);
  });
});

describe("fetchClientMetadata", () => {
  it("reads the document ChatGPT publishes, which prefers a method Argos lacks", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-30T12:00:00.000Z") });
    try {
      const metadata = await readResponse({
        clientId: "https://chatgpt.com/oauth/client.json",
        body: {
          client_id: "https://chatgpt.com/oauth/client.json",
          client_uri: "https://chatgpt.com/",
          redirect_uris: [
            "https://chatgpt.com/connector_platform_oauth_redirect",
          ],
          client_name: "ChatGPT",
          token_endpoint_auth_method: "private_key_jwt",
          token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
          grant_types: [
            "authorization_code",
            "refresh_token",
            "urn:ietf:params:oauth:grant-type:jwt-bearer",
          ],
          response_types: ["code"],
          jwks_uri: "https://chatgpt.com/oauth/jwks.json",
        },
        headers: { "cache-control": "public, max-age=3600" },
      });
      expect(metadata).toEqual({
        clientId: "https://chatgpt.com/oauth/client.json",
        clientName: "ChatGPT",
        clientUri: "https://chatgpt.com/",
        redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
        metadataExpiresAt: "2026-12-30T13:00:00.000Z",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("defaults what a minimal document leaves out", async () => {
    await expect(readResponse({ body: DOCUMENT })).resolves.toMatchObject({
      clientName: "Example",
      clientUri: null,
    });
  });

  it.each([
    [
      "another client_id",
      { ...DOCUMENT, client_id: "https://app.example.com/other.json" },
      "client_id is not the URL it is published at",
    ],
    ["no client_name", { ...DOCUMENT, client_name: undefined }, "client_name"],
    ["no redirect", { ...DOCUMENT, redirect_uris: [] }, "redirect_uris"],
    [
      "a redirect that runs a script",
      { ...DOCUMENT, redirect_uris: ["javascript:alert(1)"] },
      "redirect_uris.0 must use https",
    ],
    [
      "a remote http redirect",
      { ...DOCUMENT, redirect_uris: ["http://app.example.com/callback"] },
      "redirect_uris.0 must use https",
    ],
    [
      "a published secret",
      { ...DOCUMENT, client_secret: "secret" },
      "client_secret must not be published",
    ],
    [
      "only an authentication method Argos lacks",
      { ...DOCUMENT, token_endpoint_auth_method: "private_key_jwt" },
      "token_endpoint_auth_methods_supported must include none",
    ],
    [
      "no authorization code grant",
      { ...DOCUMENT, grant_types: ["client_credentials"] },
      "grant_types must include authorization_code",
    ],
    ["an array", [DOCUMENT], "it is not an object"],
    ["invalid JSON", "{", "it is not an object"],
    [
      "an oversized document",
      { ...DOCUMENT, padding: "a".repeat(17 * 1024) },
      "it is over 16 KB",
    ],
  ])("refuses %s", async (_name, body, reason) => {
    await expect(readResponse({ body })).rejects.toThrow(reason);
  });

  it("does not follow a redirect", async () => {
    await expect(
      readResponse({
        status: 302,
        body: "",
        headers: { location: "https://evil.example/client.json" },
      }),
    ).rejects.toThrow("expected HTTP 200, got 302");
  });

  it("refuses a document that is not served as JSON", async () => {
    await expect(
      readResponse({
        body: DOCUMENT,
        headers: { "content-type": "text/plain" },
      }),
    ).rejects.toThrow("it is not served as JSON");
  });

  it("says when the host does not answer", async () => {
    // No interceptor: the agent refuses to connect.
    await expect(fetchClientMetadata(CLIENT_ID, agent)).rejects.toThrow(
      "Argos could not reach app.example.com",
    );
  });
});

describe("getCacheSeconds", () => {
  it.each([
    [null, 300],
    ["public, max-age=3600", 3600],
    ["max-age=10", 300],
    ["max-age=31536000", 86400],
    ["no-store,no-cache,max-age=0", 300],
    ["no-cache, max-age=3600", 300],
    ["s-maxage=3600", 300],
  ])("%s → %d", (header, expected) => {
    expect(getCacheSeconds(header)).toBe(expected);
  });
});
