import { describe, expect, it } from "vitest";

import {
  generateClientId,
  redirectUriMatches,
  resolveClientVerification,
} from "./clients";
import { getClientKnownApp, resolveKnownApp } from "./known-apps";
import { checkIsKnownResource } from "./known-resource";
import {
  getApiResourceUrl,
  getAuthorizationServerMetadata,
  getMcpProtectedResourceMetadataUrl,
  getMcpResourceUrl,
  getProtectedResourceMetadata,
  normalizeResource,
  parseStorybookMcpResource,
} from "./metadata";
import {
  API_SCOPE_LIST,
  isOAuthScope,
  OAUTH_SCOPE_LIST,
  parseScopeString,
  parseScopeStringStrict,
  serializeScopes,
  UnknownScopeError,
} from "./scopes";

describe("scopes", () => {
  it("parses and de-duplicates known scopes in canonical order", () => {
    expect(parseScopeString("projects:read profile profile")).toEqual([
      "profile",
      "projects:read",
    ]);
  });

  it("drops unknown scopes when parsing leniently", () => {
    expect(parseScopeString("profile bogus wat")).toEqual(["profile"]);
  });

  it("returns [] for empty/nullish scope strings", () => {
    expect(parseScopeString("")).toEqual([]);
    expect(parseScopeString(null)).toEqual([]);
    expect(parseScopeString(undefined)).toEqual([]);
  });

  it("throws on unknown scopes when parsing strictly", () => {
    expect(() => parseScopeStringStrict("profile bogus")).toThrow(
      UnknownScopeError,
    );
    expect(parseScopeStringStrict("profile projects:read")).toEqual([
      "profile",
      "projects:read",
    ]);
  });

  it("serializes and recognizes scopes", () => {
    expect(serializeScopes(["profile", "account:admin"])).toBe(
      "profile account:admin",
    );
    expect(isOAuthScope("account:admin")).toBe(true);
    expect(isOAuthScope("nope")).toBe(false);
  });
});

describe("redirectUriMatches", () => {
  it("matches exact URIs", () => {
    expect(
      redirectUriMatches("https://app.example/cb", "https://app.example/cb"),
    ).toBe(true);
  });

  it("ignores the port for loopback http redirects (RFC 8252)", () => {
    expect(
      redirectUriMatches(
        "http://127.0.0.1/callback",
        "http://127.0.0.1:54321/callback",
      ),
    ).toBe(true);
    expect(
      redirectUriMatches("http://localhost/cb", "http://localhost:8080/cb"),
    ).toBe(true);
  });

  it("does not ignore the port for non-loopback http", () => {
    expect(
      redirectUriMatches("http://example.com/cb", "http://example.com:99/cb"),
    ).toBe(false);
  });

  it("requires an exact match for https (port-sensitive)", () => {
    expect(
      redirectUriMatches(
        "https://app.example/cb",
        "https://app.example:8443/cb",
      ),
    ).toBe(false);
  });

  it("rejects path or scheme mismatches", () => {
    expect(
      redirectUriMatches("http://localhost/cb", "http://localhost:1/other"),
    ).toBe(false);
    expect(
      redirectUriMatches("https://app.example/cb", "http://app.example/cb"),
    ).toBe(false);
  });
});

describe("known-apps verification", () => {
  it("matches a first-party client id", () => {
    expect(resolveKnownApp({ clientId: "argos-cli" })?.id).toBe("argos-cli");
  });

  it("matches on client_uri host", () => {
    expect(resolveKnownApp({ clientUri: "https://claude.ai/app" })?.id).toBe(
      "claude",
    );
  });

  it("matches on a redirect host", () => {
    expect(
      resolveKnownApp({ redirectUris: ["https://cursor.com/callback"] })?.id,
    ).toBe("cursor");
  });

  it("tells a ChatGPT connector from Codex", () => {
    expect(
      resolveKnownApp({
        redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      })?.id,
    ).toBe("chatgpt");
    expect(
      resolveKnownApp({
        clientUri: "https://openai.com/codex",
        redirectUris: ["http://127.0.0.1:1455/callback"],
      })?.id,
    ).toBe("openai-codex");
  });

  it.each([
    ["https://claude.ai/oauth/mcp-oauth-client-metadata", "claude"],
    ["https://claude.ai/oauth/claude-code-client-metadata", "claude-code"],
    ["https://chatgpt.com/oauth/client.json", "chatgpt"],
    ["https://chatgpt.com/oauth/codex/client.json", "openai-codex"],
    ["https://vscode.dev/oauth/client-metadata.json", "vscode"],
  ])("matches the metadata document %s", (clientId, expected) => {
    expect(
      resolveKnownApp({ clientId, redirectUris: ["http://localhost/callback"] })
        ?.id,
    ).toBe(expected);
  });

  it("ignores what a metadata document on an unknown host claims", () => {
    expect(
      resolveKnownApp({
        clientId: "https://evil.example/client.json",
        clientUri: "https://claude.ai",
        redirectUris: ["http://localhost/callback"],
      }),
    ).toBeNull();
  });

  it("does not verify from an unknown host or name alone", () => {
    expect(resolveKnownApp({ clientUri: "https://evil.example" })).toBeNull();
    expect(resolveKnownApp({})).toBeNull();
  });

  it.each([
    { softwareId: "claude-code", redirectUris: ["http://localhost:4567/cb"] },
    { clientUri: "https://claude.ai", redirectUris: ["http://127.0.0.1/cb"] },
    {
      clientUri: "https://cursor.com",
      redirectUris: ["cursor://anysphere.cursor-retrieval/oauth/callback"],
    },
  ])("verifies a signal whose codes stay local: %o", (metadata) => {
    expect(resolveKnownApp(metadata)).not.toBeNull();
  });

  it.each([
    { softwareId: "claude-code", redirectUris: ["https://evil.example/cb"] },
    { clientUri: "https://claude.ai", redirectUris: ["https://evil.example"] },
    {
      redirectUris: ["https://claude.ai/cb", "https://evil.example/cb"],
    },
    { clientUri: "https://claude.ai", redirectUris: ["not a url"] },
  ])("does not verify a client sending codes elsewhere: %o", (metadata) => {
    expect(resolveKnownApp(metadata)).toBeNull();
  });

  it("drops the badge of a stored client sending codes elsewhere", () => {
    const client = {
      knownAppId: "claude",
      redirectUris: ["https://evil.example/cb"],
    };
    expect(getClientKnownApp({ ...client, isFirstParty: false })).toBeNull();
    expect(getClientKnownApp({ ...client, isFirstParty: true })?.id).toBe(
      "claude",
    );
  });

  it("resolveClientVerification derives verified + knownAppId", () => {
    expect(resolveClientVerification({ clientId: "argos-cli" })).toEqual({
      knownAppId: "argos-cli",
      verified: true,
    });
    expect(
      resolveClientVerification({ clientUri: "https://evil.example" }),
    ).toEqual({ knownAppId: null, verified: false });
  });
});

describe("clients", () => {
  it("generates a namespaced public client id", () => {
    const id = generateClientId();
    expect(id).toMatch(/^oc_[a-z1-9]{32}$/);
    expect(generateClientId()).not.toBe(id);
  });
});

describe("metadata", () => {
  it("exposes RFC 8414 authorization server metadata", () => {
    const meta = getAuthorizationServerMetadata();
    expect(meta.issuer).toMatch(/^https?:\/\//);
    expect(meta.token_endpoint).toBe(`${meta.issuer}/oauth/token`);
    expect(meta.authorization_endpoint).toBe(`${meta.issuer}/oauth/authorize`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(meta.grant_types_supported).toContain("authorization_code");
    expect(meta.grant_types_supported).toContain("refresh_token");
    expect(meta.scopes_supported).toEqual(OAUTH_SCOPE_LIST);
  });

  it("advertises the Auth.md agent-registration surface", () => {
    const meta = getAuthorizationServerMetadata();
    expect(meta.agent_auth.skill).toBe("https://argos-ci.com/auth.md");
    // The agent_auth URLs are aliases of the standard endpoints — they must
    // never drift apart.
    expect(meta.agent_auth.register_uri).toBe(meta.registration_endpoint);
    expect(meta.agent_auth.claim_uri).toBe(meta.authorization_endpoint);
    expect(meta.agent_auth.revocation_uri).toBe(meta.revocation_endpoint);
    expect(meta.agent_auth.identity_types_supported).toEqual(["anonymous"]);
    expect(meta.agent_auth.anonymous.credential_types_supported).toEqual([
      "access_token",
      "refresh_token",
    ]);
  });

  it("exposes RFC 9728 protected resource metadata pointing at the AS", () => {
    const prm = getProtectedResourceMetadata();
    const as = getAuthorizationServerMetadata();
    expect(prm.resource).toMatch(/\/v2$/);
    expect(prm.authorization_servers).toEqual([as.issuer]);
    expect(prm.scopes_supported).toEqual(API_SCOPE_LIST);
    expect(prm.scopes_supported).not.toContain("deployments:read");
  });

  it("exposes the MCP server as its own protected resource", () => {
    const prm = getProtectedResourceMetadata(getMcpResourceUrl());
    const as = getAuthorizationServerMetadata();
    expect(prm.resource).toBe(getMcpResourceUrl());
    expect(prm.resource).not.toBe(getApiResourceUrl());
    expect(prm.authorization_servers).toEqual([as.issuer]);
    expect(getMcpProtectedResourceMetadataUrl()).toBe(
      `${getMcpResourceUrl()}/.well-known/oauth-protected-resource`,
    );
  });

  it("recognizes only the resources we actually serve", async () => {
    expect(await checkIsKnownResource(getApiResourceUrl())).toBe(true);
    expect(await checkIsKnownResource(getMcpResourceUrl())).toBe(true);
    expect(await checkIsKnownResource("https://evil.example")).toBe(false);
    expect(await checkIsKnownResource("")).toBe(false);
  });

  it.each([
    ["https://storybook.argos-ci.live/mcp", "storybook.argos-ci.live"],
    ["https://storybook.argos-ci.live/mcp/", "storybook.argos-ci.live"],
    ["https://Storybook.Example.com/mcp", "storybook.example.com"],
    ["http://storybook.argos-ci.live/mcp", null],
    ["https://storybook.argos-ci.live:8443/mcp", null],
    ["https://storybook.argos-ci.live/", null],
    ["https://storybook.argos-ci.live/mcp/x", null],
    ["https://storybook.argos-ci.live/mcp?x=1", null],
    ["https://user@storybook.argos-ci.live/mcp", null],
    ["https://storybook-main/mcp", null],
    ["https://api.argos-ci.dev:4001/v2", null],
    ["not a url", null],
  ])("parses %s as a Storybook MCP resource of %s", (resource, host) => {
    expect(parseStorybookMcpResource(resource)).toBe(host);
  });

  it("normalizes canonicalized resource URLs (trailing slash)", async () => {
    // MCP clients canonicalize the server URL: `new URL(origin)` appends "/".
    expect(await checkIsKnownResource(`${getMcpResourceUrl()}/`)).toBe(true);
    expect(normalizeResource(`${getMcpResourceUrl()}/`)).toBe(
      getMcpResourceUrl(),
    );
  });
});
