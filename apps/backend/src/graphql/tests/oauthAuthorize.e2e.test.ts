import { createHash } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { getAuthPayloadFromOAuthAccessToken } from "@/auth/oauth-access-token";
import {
  OAuthAccessToken,
  OAuthClient,
  OAuthGrant,
  OAuthGrantAccount,
  OAuthRefreshToken,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { consumeAuthorizationCode } from "@/oauth/authorization-code";
import {
  getApiResourceUrl,
  getAuthorizationServerMetadata,
  getMcpResourceUrl,
} from "@/oauth/metadata";
import { mountOAuthServer } from "@/oauth/router";
import { API_SCOPE_LIST } from "@/oauth/scopes";
import { issueTokens, revokeGrant, rotateRefreshToken } from "@/oauth/tokens";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp, type MockedViewer } from "./util";

const REGISTERED_REDIRECT = "http://localhost/callback";
// Loopback callback with an ephemeral port (RFC 8252): must still match.
const ACTUAL_REDIRECT = "http://localhost:52123/callback";

function createTestClient(
  overrides?: Pick<OAuthClient, "clientId" | "metadataExpiresAt">,
) {
  return OAuthClient.query().insertAndFetch({
    clientId: "test-client",
    clientName: "Test Client",
    redirectUris: [REGISTERED_REDIRECT],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    tokenEndpointAuthMethod: "none",
    isFirstParty: false,
    verified: false,
    ...overrides,
  });
}

const AuthorizeMutation = `
  mutation Authorize($input: AuthorizeOAuthConsentInput!) {
    authorizeOAuthConsent(input: $input) {
      redirectUri
    }
  }
`;

const ConsentInfoQuery = `
  query ConsentInfo($clientId: ID!, $redirectUri: String!, $scope: String!) {
    oauthConsentInfo(
      clientId: $clientId
      redirectUri: $redirectUri
      scope: $scope
    ) {
      scopes {
        scope
      }
    }
  }
`;

describe("OAuth authorization flow", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("mints a code that exchanges into a valid, scoped access token", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const codeVerifier = "s".repeat(64);
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    const res = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: ACTUAL_REDIRECT,
            scopes: ["profile", "projects:read"],
            accountIds: [userAccount.id],
            state: "xyz",
            codeChallenge,
            codeChallengeMethod: "S256",
          },
        },
      });

    expectNoGraphQLError(res);
    const redirectUri = res.body.data.authorizeOAuthConsent.redirectUri;
    const url = new URL(redirectUri);
    expect(url.searchParams.get("state")).toBe("xyz");
    // RFC 9207: the client checks it against the issuer it discovered.
    const { issuer } = getAuthorizationServerMetadata();
    expect(url.searchParams.get("iss")).toBe(issuer);
    const code = url.searchParams.get("code");
    expect(code).toBeTruthy();

    // Exchange the code (what POST /oauth/token does).
    const payload = await consumeAuthorizationCode({
      code: code!,
      codeVerifier,
      clientId: client.clientId,
      redirectUri: ACTUAL_REDIRECT,
    });
    expect(payload).not.toBeNull();

    // The code is single-use.
    const replay = await consumeAuthorizationCode({
      code: code!,
      codeVerifier,
      clientId: client.clientId,
      redirectUri: ACTUAL_REDIRECT,
    });
    expect(replay).toBeNull();

    const tokens = await issueTokens({
      grantId: payload!.grantId,
      scopes: ["profile", "projects:read"],
      resource: payload!.resource,
    });
    expect(tokens.accessToken).toMatch(/^argos_oat_/);
    expect(tokens.refreshToken).toMatch(/^argos_ort_/);

    // The access token validates and carries the right identity + scopes.
    const auth = await getAuthPayloadFromOAuthAccessToken(tokens.accessToken);
    expect(auth.type).toBe("oauth");
    expect(auth.account.id).toBe(userAccount.id);
    expect(auth.clientId).toBe(client.clientId);
    expect([...auth.oauthScopes].sort()).toEqual(["profile", "projects:read"]);
    expect(auth.scope.map((a) => a.id)).toEqual([userAccount.id]);
  });

  it("connects a client identified by a metadata document", async () => {
    const userAccount = await factory.UserAccount.create();
    const { user } = await userAccount.$fetchGraph("user");
    invariant(user, "The account has no user");
    const client = await createTestClient({
      clientId: "https://app.example.com/oauth/client.json",
      // The document is read by the consent page only.
      metadataExpiresAt: new Date(0).toISOString(),
    });
    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user, account: userAccount },
    );
    const router = express.Router();
    mountOAuthServer(router);
    app.use(router);

    const codeVerifier = "s".repeat(64);
    const consent = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: ACTUAL_REDIRECT,
            scopes: ["profile"],
            accountIds: [userAccount.id],
            codeChallenge: createHash("sha256")
              .update(codeVerifier)
              .digest("base64url"),
            codeChallengeMethod: "S256",
          },
        },
      });
    expectNoGraphQLError(consent);
    const exchange = {
      grant_type: "authorization_code",
      client_id: client.clientId,
      redirect_uri: ACTUAL_REDIRECT,
      code_verifier: codeVerifier,
      code: new URL(
        consent.body.data.authorizeOAuthConsent.redirectUri,
      ).searchParams.get("code"),
    };

    // Credentials Argos cannot check are refused, not ignored.
    const authenticated = await request(app)
      .post("/oauth/token")
      .type("form")
      .send({ ...exchange, client_assertion: "jwt" });
    expect(authenticated.status).toBe(401);
    expect(authenticated.body.error).toBe("invalid_client");

    const tokens = await request(app)
      .post("/oauth/token")
      .type("form")
      .send(exchange);
    expect(tokens.status).toBe(200);
    const auth = await getAuthPayloadFromOAuthAccessToken(
      tokens.body.access_token,
    );
    expect(auth.clientId).toBe(client.clientId);
  });

  it("reads a metadata document for a signed-in user only", async () => {
    const userAccount = await factory.UserAccount.create();
    const { user } = await userAccount.$fetchGraph("user");
    invariant(user, "The account has no user");
    const queryConsent = async (viewer: MockedViewer | null) =>
      request(
        await createApolloServerApp(
          apolloServer,
          createApolloMiddleware,
          viewer,
        ),
      )
        .post("/graphql")
        .send({
          query: ConsentInfoQuery,
          variables: {
            // Refused before any request, so the test makes none.
            clientId: "https://127.0.0.1/client.json",
            redirectUri: ACTUAL_REDIRECT,
            scope: "",
          },
        });

    const anonymous = await queryConsent(null);
    expect(anonymous.body.errors[0].extensions.code).toBe("UNAUTHENTICATED");

    const signedIn = await queryConsent({ user, account: userAccount });
    expect(signedIn.body.errors[0]).toMatchObject({
      message: expect.stringContaining("is not a URL Argos can read"),
      extensions: { code: "BAD_USER_INPUT" },
    });
  });

  it.each([
    { scope: "", expected: API_SCOPE_LIST },
    { scope: "projects:read", expected: ["projects:read"] },
    { scope: "unknown", expected: [] },
  ])('offers the scopes to consent to for "$scope"', async (args) => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();
    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: ConsentInfoQuery,
        variables: {
          clientId: client.clientId,
          redirectUri: ACTUAL_REDIRECT,
          scope: args.scope,
        },
      });

    expectNoGraphQLError(res);
    expect(
      res.body.data.oauthConsentInfo.scopes.map(
        (entry: { scope: string }) => entry.scope,
      ),
    ).toEqual(args.expected);
  });

  it("mints an independent grant per authorization, leaving prior sessions alive", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    // Run the consent mutation and resolve it down to the created grant.
    const authorize = async () => {
      const codeVerifier = "s".repeat(64);
      const codeChallenge = createHash("sha256")
        .update(codeVerifier)
        .digest("base64url");
      const res = await request(app)
        .post("/graphql")
        .send({
          query: AuthorizeMutation,
          variables: {
            input: {
              clientId: client.clientId,
              redirectUri: ACTUAL_REDIRECT,
              scopes: ["profile", "projects:read"],
              accountIds: [userAccount.id],
              codeChallenge,
              codeChallengeMethod: "S256",
            },
          },
        });
      expectNoGraphQLError(res);
      const code = new URL(
        res.body.data.authorizeOAuthConsent.redirectUri,
      ).searchParams.get("code");
      const payload = await consumeAuthorizationCode({
        code: code!,
        codeVerifier,
        clientId: client.clientId,
        redirectUri: ACTUAL_REDIRECT,
      });
      expect(payload).not.toBeNull();
      return payload!;
    };

    // Machine A logs in and gets a token.
    const a = await authorize();
    const aTokens = await issueTokens({
      grantId: a.grantId,
      scopes: ["profile", "projects:read"],
      resource: null,
    });
    await getAuthPayloadFromOAuthAccessToken(aTokens.accessToken);

    // Machine B logs in under the same user + client.
    const b = await authorize();

    // Each login is its own grant, so B does not disturb A.
    expect(b.grantId).not.toBe(a.grantId);
    expect(
      await OAuthGrant.query().where({ userId: userAccount.userId! }),
    ).toHaveLength(2);

    // Machine A's token keeps working after B logs in.
    const auth = await getAuthPayloadFromOAuthAccessToken(aTokens.accessToken);
    expect(auth.grantId).toBe(a.grantId);
  });

  it("grants scopes added after the client registered", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    // Registered (RFC 7591) before `media:read` existed.
    const client = await createTestClient();
    await client.$query().patch({ scope: "profile projects:read" });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: ACTUAL_REDIRECT,
            scopes: ["profile", "projects:read", "media:read"],
            accountIds: [userAccount.id],
            codeChallenge: "challenge",
            codeChallengeMethod: "S256",
            resource: `${getMcpResourceUrl()}/`,
          },
        },
      });

    expectNoGraphQLError(res);
    const [grant] = await OAuthGrant.query();
    expect(grant?.scopes).toEqual(["profile", "projects:read", "media:read"]);
  });

  it("rejects a consent for a resource we do not serve (RFC 8707)", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const codeVerifier = "s".repeat(64);
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    const res = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: ACTUAL_REDIRECT,
            scopes: ["profile"],
            accountIds: [userAccount.id],
            codeChallenge,
            codeChallengeMethod: "S256",
            resource: "https://evil.example",
          },
        },
      });
    expect(res.body.errors?.[0]?.message).toBe("Unknown resource");
  });

  it("accepts a consent bound to the canonicalized MCP resource and normalizes it", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const codeVerifier = "s".repeat(64);
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    const res = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: ACTUAL_REDIRECT,
            scopes: ["profile"],
            accountIds: [userAccount.id],
            codeChallenge,
            codeChallengeMethod: "S256",
            // MCP clients canonicalize the server URL, adding a trailing
            // slash — the exact form Claude Code sends.
            resource: `${getMcpResourceUrl()}/`,
          },
        },
      });
    expectNoGraphQLError(res);
    const code = new URL(
      res.body.data.authorizeOAuthConsent.redirectUri,
    ).searchParams.get("code");
    const payload = await consumeAuthorizationCode({
      code: code!,
      codeVerifier,
      clientId: client.clientId,
      redirectUri: ACTUAL_REDIRECT,
    });
    expect(payload?.resource).toBe(getMcpResourceUrl());
  });

  it("refuses to rotate a refresh token onto an unknown resource (invalid_target)", async () => {
    const userAccount = await factory.UserAccount.create();
    const client = await createTestClient();
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: userAccount.userId!,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: userAccount.id,
    });
    const tokens = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: null,
    });

    const rotated = await rotateRefreshToken({
      refreshToken: tokens.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: "https://evil.example",
    });
    expect(rotated).toEqual({ ok: false, error: "invalid_target" });

    // The refused rotation must not have consumed the refresh token.
    const retried = await rotateRefreshToken({
      refreshToken: tokens.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: getMcpResourceUrl(),
    });
    expect(retried.ok).toBe(true);
  });

  it("keeps a sibling session alive when another session refreshes (ARG-466)", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    // Two independent sessions (grants) for the same user + client.
    const openSession = async () => {
      const grant = await OAuthGrant.query().insertAndFetch({
        userId: userAccount.userId!,
        oauthClientId: client.id,
        scopes: ["profile"],
        lastUsedAt: null,
        revokedAt: null,
      });
      await OAuthGrantAccount.query().insert({
        oauthGrantId: grant.id,
        accountId: userAccount.id,
      });
      return issueTokens({
        grantId: grant.id,
        scopes: ["profile"],
        resource: null,
      });
    };
    const a = await openSession();
    const b = await openSession();

    // Machine B refreshes, rotating only its own refresh-token family.
    const rotated = await rotateRefreshToken({
      refreshToken: b.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: null,
    });
    expect(rotated.ok).toBe(true);

    // Machine A is untouched: its access token still authenticates and its
    // refresh token still rotates.
    await getAuthPayloadFromOAuthAccessToken(a.accessToken);
    const aRotated = await rotateRefreshToken({
      refreshToken: a.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: null,
    });
    expect(aRotated.ok).toBe(true);
  });

  it("rejects an unregistered redirect_uri at consent", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: AuthorizeMutation,
        variables: {
          input: {
            clientId: client.clientId,
            redirectUri: "https://evil.example/callback",
            scopes: ["profile"],
            accountIds: [userAccount.id],
            codeChallenge: "challenge",
            codeChallengeMethod: "S256",
          },
        },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].message).toBe(
      "Invalid redirect_uri for this client",
    );
    expect(await OAuthGrant.query()).toHaveLength(0);
  });

  it("rotates refresh tokens and revokes the grant on reuse", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: userAccount.userId!,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: userAccount.id,
    });
    const initial = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: null,
    });

    // First rotation succeeds.
    const rotated = await rotateRefreshToken({
      refreshToken: initial.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: null,
    });
    if (!rotated.ok) {
      throw new Error("expected the first rotation to succeed");
    }

    // Reusing the now-rotated token is treated as theft: the grant is revoked.
    const reused = await rotateRefreshToken({
      refreshToken: initial.refreshToken,
      clientId: client.clientId,
      requestedScopes: null,
      resource: null,
    });
    expect(reused.ok).toBe(false);

    const refreshedGrant = await OAuthGrant.query().findById(grant.id);
    expect(refreshedGrant?.revokedAt).not.toBeNull();

    // Tokens minted by the (now revoked) grant no longer authenticate.
    await expect(
      getAuthPayloadFromOAuthAccessToken(rotated.tokens.accessToken),
    ).rejects.toThrow();
  });

  it("only lets one concurrent rotation of the same refresh token win", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: userAccount.userId!,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: userAccount.id,
    });
    const initial = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: null,
    });

    // Two requests present the same refresh token at the same time: exactly one
    // must succeed, and only one new refresh token may exist for the grant.
    const [a, b] = await Promise.all([
      rotateRefreshToken({
        refreshToken: initial.refreshToken,
        clientId: client.clientId,
        requestedScopes: null,
        resource: null,
      }),
      rotateRefreshToken({
        refreshToken: initial.refreshToken,
        clientId: client.clientId,
        requestedScopes: null,
        resource: null,
      }),
    ]);

    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const live = await OAuthRefreshToken.query()
      .where({ oauthGrantId: grant.id })
      .whereNull("revokedAt");
    expect(live).toHaveLength(1);
  });

  it("rejects an access token bound to a different resource (audience)", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: userAccount.userId!,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: userAccount.id,
    });

    // A token bound to another resource server must not authenticate here.
    const foreign = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: "https://mcp.example/other",
    });
    await expect(
      getAuthPayloadFromOAuthAccessToken(foreign.accessToken),
    ).rejects.toThrow();

    // A token bound to this API's resource authenticates fine.
    const bound = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: getApiResourceUrl(),
    });
    const auth = await getAuthPayloadFromOAuthAccessToken(bound.accessToken);
    expect(auth.type).toBe("oauth");
  });

  it("revoking a grant invalidates its access tokens", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const client = await createTestClient();
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: userAccount.userId!,
      oauthClientId: client.id,
      scopes: ["profile"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: userAccount.id,
    });
    const tokens = await issueTokens({
      grantId: grant.id,
      scopes: ["profile"],
      resource: null,
    });

    // Valid before revocation.
    await getAuthPayloadFromOAuthAccessToken(tokens.accessToken);

    await revokeGrant(grant.id);

    await expect(
      getAuthPayloadFromOAuthAccessToken(tokens.accessToken),
    ).rejects.toThrow();
    expect(await OAuthAccessToken.query().whereNull("revokedAt")).toHaveLength(
      0,
    );
  });
});
