import { once } from "node:events";
import { invariant } from "@argos/util/invariant";
import {
  Client,
  StreamableHTTPClientTransport,
  type ClientOptions,
} from "@modelcontextprotocol/client";
import express from "express";
import request from "supertest";
import { test as base, describe, expect, vi } from "vitest";
import { z } from "zod";

import {
  Account,
  Build,
  Comment,
  OAuthClient,
  OAuthGrant,
  OAuthGrantAccount,
  Project,
  User,
  UserAccessTokenScope,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import * as discord from "@/discord";
import { getApiResourceUrl, getMcpResourceUrl } from "@/oauth/metadata";
import { API_SCOPE_LIST, type OAuthScope } from "@/oauth/scopes";
import { issueTokens } from "@/oauth/tokens";

import { mcpRouter } from "./router";

// Real notifications are already disabled in tests (no webhook URL is set);
// spy on the sender only to assert it is not called.
const notifyDiscord = vi
  .spyOn(discord, "notifyDiscord")
  .mockResolvedValue(undefined);

const app = express();
app.use(mcpRouter);

const ACCEPT = "application/json, text/event-stream";

type RpcResponse = {
  result?: {
    tools?: {
      name: string;
      inputSchema: { properties?: Record<string, { type?: unknown }> };
      annotations?: { title?: string };
    }[];
    content?: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

async function rpc(
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  { scheme = "Bearer" }: { scheme?: string } = {},
) {
  let req = request(app)
    .post("/")
    .set("Accept", ACCEPT)
    .set("Content-Type", "application/json");
  if (token) {
    req = req.set("Authorization", `${scheme} ${token}`);
  }
  const res = await req.send({ jsonrpc: "2.0", id: 1, method, params });
  return { status: res.status, headers: res.headers, body: readBody(res) };
}

/** The JSON body, or the message of an SSE response. */
function readBody(res: request.Response) {
  if (res.type !== "text/event-stream") {
    return res.body;
  }
  const data = res.text.split("\n").find((line) => line.startsWith("data: "));
  invariant(data, "SSE response without a message");
  return JSON.parse(data.slice("data: ".length));
}

async function createOAuthAccessToken(input: {
  userAccount: Account;
  scopes: OAuthScope[];
  resource: string | null;
  /** Well-known app the client was matched to at registration, if any. */
  knownAppId?: string;
}) {
  const client = await OAuthClient.query().insertAndFetch({
    clientId: "test-mcp-client",
    clientName: "Test MCP Client",
    redirectUris: ["http://localhost/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    tokenEndpointAuthMethod: "none",
    isFirstParty: false,
    verified: input.knownAppId !== undefined,
    knownAppId: input.knownAppId ?? null,
  });
  const grant = await OAuthGrant.query().insertAndFetch({
    userId: input.userAccount.userId!,
    oauthClientId: client.id,
    scopes: input.scopes,
    lastUsedAt: null,
    revokedAt: null,
  });
  await OAuthGrantAccount.query().insert({
    oauthGrantId: grant.id,
    accountId: input.userAccount.id,
  });
  const tokens = await issueTokens({
    grantId: grant.id,
    scopes: input.scopes,
    resource: input.resource,
  });
  return tokens.accessToken;
}

async function connectClient(url: URL, token: string, options: ClientOptions) {
  const client = new Client({ name: "test-client", version: "0.0.0" }, options);
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

const test = base.extend<{
  user: User;
  userAccount: Account;
  patToken: string;
  project: Project;
  build: Build;
  mcpUrl: URL;
}>({
  user: async ({}, use) => {
    await setupDatabase();
    const user = await factory.User.create();
    await use(user);
  },
  userAccount: async ({ user }, use) => {
    const userAccount = await factory.UserAccount.create({
      userId: user.id,
      name: "Jane Doe",
      slug: "jane-doe",
    });
    await use(userAccount);
  },
  patToken: async ({ user, userAccount }, use) => {
    const token = `arp_${"e".repeat(36)}`;
    const userAccessToken = await factory.UserAccessToken.create({
      userId: user.id,
      token: hashToken(token),
    });
    await UserAccessTokenScope.query().insert({
      userAccessTokenId: userAccessToken.id,
      accountId: userAccount.id,
    });
    await use(token);
  },
  project: async ({ userAccount }, use) => {
    const project = await factory.Project.create({
      accountId: userAccount.id,
      name: "awesome-project",
    });
    await factory.createProjectToken({
      projects: [project],
      token: "the-awesome-token",
    });
    await use(project);
  },
  build: async ({ project }, use) => {
    const bucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
    });
    const build = await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: bucket.id,
    });
    await use(build);
  },
  mcpUrl: async ({}, use) => {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    invariant(typeof address === "object" && address, "server not listening");
    await use(new URL(`http://127.0.0.1:${address.port}/`));
    await new Promise((resolve) => server.close(resolve));
  },
});

describe("MCP server", () => {
  test("responds 401 with the OAuth discovery handshake when unauthenticated", async ({
    user: _user,
  }) => {
    const res = await rpc(null, "tools/list");
    expect(res.status).toBe(401);
    // No `error`: the request carried no token to find fault with.
    expect(res.headers["www-authenticate"]).toBe(
      `Bearer resource_metadata="${getMcpResourceUrl()}/.well-known/oauth-protected-resource", scope="${API_SCOPE_LIST.join(" ")}"`,
    );
  });

  test("responds 401 invalid_token to a token it does not know", async ({
    user: _user,
  }) => {
    const res = await rpc("not-a-token", "tools/list");
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toContain('error="invalid_token"');
  });

  test("rejects project tokens", async ({ project: _project }) => {
    const res = await rpc("the-awesome-token", "tools/list");
    expect(res.status).toBe(401);
    expect(res.body.error).toContain("project API keys are not accepted");
  });

  // Hosted connectors call on behalf of all their users from a handful of
  // shared IPs, so a budget per IP would be one budget for all of them.
  test("rate-limits each credential on its own budget, not its IP's", async ({
    patToken,
    userAccount,
  }) => {
    const oauthToken = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: getMcpResourceUrl(),
    });
    // `RateLimit-Policy` names the bucket the request was counted in.
    const bucket = async (token: string | null) =>
      (await rpc(token, "tools/list")).headers["ratelimit-policy"];

    const pat = await bucket(patToken);
    expect(await bucket(patToken)).toBe(pat);
    const oauth = await bucket(oauthToken);
    expect(oauth).not.toBe(pat);

    // Requests that do not authenticate are all counted against the IP.
    const anonymous = await bucket(null);
    expect(await bucket("not-a-token")).toBe(anonymous);
    expect([pat, oauth]).not.toContain(anonymous);
  });

  test("serves the protected resource metadata", async () => {
    const res = await request(app)
      .get("/.well-known/oauth-protected-resource")
      .expect(200);
    expect(res.body.resource).toBe(getMcpResourceUrl());
    expect(res.body.authorization_servers).toHaveLength(1);
  });

  test("serves the server card the AI catalog lists", async () => {
    const catalog = await request(app)
      .get("/.well-known/ai-catalog.json")
      .expect(200);
    expect(catalog.type).toBe("application/ai-catalog+json");
    const [entry] = catalog.body.entries;
    expect(entry.url).toBe(`${getMcpResourceUrl()}/server-card`);

    const res = await request(app)
      .get("/server-card")
      .set("Origin", "https://client.example")
      .expect(200);
    expect(res.type).toBe(entry.type);
    expect(res.headers).toMatchObject({
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=3600",
    });
    expect(res.body).toMatchObject({
      name: "com.argos-ci/argos",
      remotes: [{ type: "streamable-http", url: getMcpResourceUrl() }],
    });
    // Beyond 100 characters, clients refuse the card.
    expect(res.body.description.length).toBeLessThanOrEqual(100);

    const etag = res.headers["etag"];
    invariant(etag, "server card without an ETag");
    await request(app)
      .get("/server-card")
      .set("If-None-Match", etag)
      .expect(304);
  });

  test("still serves the draft server card", async () => {
    const cardRes = await request(app)
      .get("/.well-known/mcp/server-card.json")
      .expect(200);
    const card = cardRes.body;
    expect(card.endpoint).toBe(getMcpResourceUrl());
    expect(card.transport).toEqual({
      type: "streamable-http",
      endpoint: getMcpResourceUrl(),
    });
    expect(card.remotes[0].authentication).toEqual({
      type: "oauth2",
      resourceMetadata: `${getMcpResourceUrl()}/.well-known/oauth-protected-resource`,
    });
  });

  test("mirrors the authorization server metadata for legacy MCP clients", async () => {
    const res = await request(app)
      .get("/.well-known/oauth-authorization-server")
      .expect(200);
    expect(res.body.issuer).toMatch(/^https?:\/\//);
    expect(res.body.token_endpoint).toBe(`${res.body.issuer}/oauth/token`);
  });

  test("serves the OpenAI domain verification token as plain text", async () => {
    const res = await request(app)
      .get("/.well-known/openai-apps-challenge")
      .expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    expect(res.text).toBe("7NPlZpcGuEyt3qCDdq3Sk67ejbAzl8k8jmBAgjNIoVA");
  });

  test("redirects humans to the documentation", async () => {
    const res = await request(app).get("/").set("Accept", "text/html");
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toContain("argos-ci.com/docs");
  });

  test("responds 405 to MCP clients probing the SSE stream", async () => {
    const res = await request(app).get("/").set("Accept", "text/event-stream");
    expect(res.status).toBe(405);
    expect(res.headers["allow"]).toBe("POST");
  });

  test("responds 405 to DELETE (stateless, no session to terminate)", async () => {
    const res = await request(app).delete("/");
    expect(res.status).toBe(405);
    expect(res.headers["allow"]).toBe("POST");
  });

  test("lists the derived tools with a PAT", async ({ patToken }) => {
    const res = await rpc(patToken, "tools/list");
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    const names = body.result!.tools!.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(["getMe", "listBuilds", "createReview"]),
    );
    expect(names).not.toContain("createBuild");
  });

  test("gives every tool an annotations title and every argument a type", async ({
    patToken,
  }) => {
    // The Claude connectors directory flags a tool without either.
    const res = await rpc(patToken, "tools/list");
    const tools = (res.body as RpcResponse).result!.tools!;
    expect(
      tools.filter((tool) => !tool.annotations?.title).map((tool) => tool.name),
    ).toEqual([]);
    expect(
      tools.flatMap((tool) =>
        Object.entries(tool.inputSchema.properties ?? {})
          .filter(([, property]) => property.type === undefined)
          .map(([key]) => `${tool.name}.${key}`),
      ),
    ).toEqual([]);
  });

  test("calls getMe with a PAT", async ({ patToken, userAccount }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "getMe",
      arguments: {},
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.result!.isError).toBeUndefined();
    expect(body.result!.structuredContent).toEqual({
      id: userAccount.id,
      slug: "jane-doe",
      name: "Jane Doe",
      accounts: [
        {
          id: userAccount.id,
          slug: "jane-doe",
          name: "Jane Doe",
          type: "user",
        },
      ],
    });
  });

  test("calls listBuilds with a PAT", async ({
    patToken,
    project: _project,
  }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "listBuilds",
      arguments: {
        owner: "jane-doe",
        project: "awesome-project",
        perPage: "10",
      },
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.result!.isError).toBeUndefined();
    expect(body.result!.structuredContent).toMatchObject({
      results: [],
      pageInfo: { total: 0, page: 1, perPage: 10 },
    });
  });

  test("forwards arguments that the API schema transforms (getAccountAnalytics)", async ({
    patToken,
  }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "getAccountAnalytics",
      arguments: {
        accountSlug: "jane-doe",
        from: "2026-11-06T10:04:39.000+00:00",
        to: "2026-11-13T10:04:39Z",
        groupBy: "day",
        projectNames: "awesome-project",
      },
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.result!.isError).toBeUndefined();
    expect(body.result!.structuredContent).toMatchObject({
      screenshots: { all: { total: 0 } },
      builds: { all: { total: 0 } },
    });
  });

  test("calls a write tool with a JSON body (createProject)", async ({
    patToken,
  }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "createProject",
      arguments: { name: "mcp-created", accountSlug: "jane-doe" },
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.result!.isError).toBeUndefined();
    expect(body.result!.structuredContent).toMatchObject({
      name: "mcp-created",
    });
    const project = await Project.query().findOne({ name: "mcp-created" });
    expect(project).toBeDefined();
    // `jane-doe` is a personal account, which no longer triggers a project
    // creation notification. The module mock above is what guarantees a real
    // Discord webhook can never fire from tests.
    expect(vi.mocked(notifyDiscord)).not.toHaveBeenCalled();
  });

  test("attributes a comment to the agent behind the MCP client", async ({
    userAccount,
    build,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["comments:write"],
      resource: getMcpResourceUrl(),
      knownAppId: "claude-code",
    });

    const res = await rpc(token, "tools/call", {
      name: "createBuildComment",
      arguments: {
        owner: "jane-doe",
        project: "awesome-project",
        buildNumber: String(build.number),
        body: "The header overflows on mobile",
      },
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.result!.isError).toBeUndefined();
    expect(body.result!.structuredContent).toMatchObject({
      agent: { id: "claude-code", name: "Claude Code" },
    });

    const comment = await Comment.query().findOne({ buildId: build.id });
    expect(comment?.agent).toBe("claude-code");
  });

  test("still marks a comment as agent-made for an unrecognized MCP client", async ({
    userAccount,
    build,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["comments:write"],
      resource: getMcpResourceUrl(),
    });

    const res = await rpc(token, "tools/call", {
      name: "createBuildComment",
      arguments: {
        owner: "jane-doe",
        project: "awesome-project",
        buildNumber: String(build.number),
        body: "Same, from an unknown client",
      },
    });
    expect(res.status).toBe(200);
    expect((res.body as RpcResponse).result!.structuredContent).toMatchObject({
      agent: { id: "unknown", name: null },
    });
  });

  test("rejects invalid tool arguments", async ({ patToken }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "listBuilds",
      arguments: { owner: "jane-doe" },
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    // The SDK validates arguments against the same Zod schemas as the API and
    // surfaces failures as tool errors.
    expect(body.result!.isError).toBe(true);
    expect(body.result!.content![0]!.text).toMatch(/input validation error/i);
  });

  test("enforces OAuth scopes per tool call", async ({
    userAccount,
    project: _project,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: getMcpResourceUrl(),
    });

    // `getMe` requires `profile` — allowed.
    const meRes = await rpc(token, "tools/call", {
      name: "getMe",
      arguments: {},
    });
    expect((meRes.body as RpcResponse).result!.isError).toBeUndefined();

    // `listBuilds` requires `projects:read` — rejected by the API layer.
    const buildsRes = await rpc(token, "tools/call", {
      name: "listBuilds",
      arguments: { owner: "jane-doe", project: "awesome-project" },
    });
    const body = buildsRes.body as RpcResponse;
    expect(body.result!.isError).toBe(true);
    expect(body.result!.content![0]!.text).toContain("Insufficient scope");
    expect(body.result!.content![0]!.text).toContain("projects:read");
  });

  test("accepts OAuth tokens bound to the REST API resource", async ({
    userAccount,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: getApiResourceUrl(),
    });
    const res = await rpc(token, "tools/list");
    expect(res.status).toBe(200);
  });

  test("accepts OAuth tokens with a canonicalized (trailing-slash) resource", async ({
    userAccount,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: `${getMcpResourceUrl()}/`,
    });
    const res = await rpc(token, "tools/list");
    expect(res.status).toBe(200);
  });

  test("accepts the bearer scheme in any letter case", async ({
    userAccount,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: getMcpResourceUrl(),
    });
    // A tool call authenticates twice: at the MCP endpoint, then in the API
    // layer the call is dispatched to.
    const res = await rpc(
      token,
      "tools/call",
      { name: "getMe", arguments: {} },
      { scheme: "bearer" },
    );
    expect(res.status).toBe(200);
    expect(res.body.result).toMatchObject({
      structuredContent: { slug: "jane-doe" },
    });
  });

  test("rejects OAuth tokens bound to a foreign resource", async ({
    userAccount,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["profile"],
      resource: "https://evil.example",
    });
    const res = await rpc(token, "tools/list");
    expect(res.status).toBe(401);
    expect(res.body.error).toContain("not issued for this resource");
    expect(res.headers["www-authenticate"]).toContain(
      "oauth-protected-resource",
    );
  });

  test("returns an error for an unknown tool", async ({ patToken }) => {
    const res = await rpc(patToken, "tools/call", {
      name: "doesNotExist",
      arguments: {},
    });
    expect(res.status).toBe(200);
    const body = res.body as RpcResponse;
    expect(body.error).toMatchObject({
      code: -32602,
      message: expect.stringMatching(/not found/i),
    });
  });
});

/** Opens with the `initialize` handshake. */
const LEGACY: ClientOptions = {};

/**
 * Never initializes: every request carries its protocol version. Pinned, the
 * client cannot fall back to the handshake.
 */
const MODERN: ClientOptions = {
  versionNegotiation: { mode: { pin: "2026-07-28" } },
};

describe.for([
  { era: "2025-11-25", options: LEGACY },
  { era: "2026-07-28", options: MODERN },
])("an MCP client on $era", ({ era, options }) => {
  // The card is advisory: what it declares must match what the server actually
  // reports to a client.
  test("sees what the server card declares", async ({ mcpUrl, patToken }) => {
    const client = await connectClient(mcpUrl, patToken, options);
    try {
      expect(client.getNegotiatedProtocolVersion()).toBe(era);
      const card = (await request(app).get("/server-card")).body;
      expect(client.getServerVersion()).toMatchObject({
        title: card.title,
        version: card.version,
      });
      const draft = (
        await request(app).get("/.well-known/mcp/server-card.json")
      ).body;
      expect(client.getServerVersion()).toEqual(draft.serverInfo);
      expect(client.getServerCapabilities()).toEqual({
        ...draft.capabilities,
        extensions: {
          "io.modelcontextprotocol/skills": {},
          // The extension is defined for 2026-07-28 and later only.
          ...(era === "2026-07-28" && { "io.modelcontextprotocol/events": {} }),
        },
      });
    } finally {
      await client.close();
    }
  });

  test("lists and calls the tools", async ({ mcpUrl, patToken }) => {
    const client = await connectClient(mcpUrl, patToken, options);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(["getMe", "listBuilds"]),
      );
      const result = await client.callTool({ name: "getMe", arguments: {} });
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toMatchObject({ slug: "jane-doe" });
    } finally {
      await client.close();
    }
  });
});

test("lets a client share what every caller gets the same way", async ({
  mcpUrl,
  patToken,
}) => {
  const client = await connectClient(mcpUrl, patToken, MODERN);
  try {
    const tools = await client.request(
      { method: "tools/list", params: {} },
      z.looseObject({}),
    );
    expect(tools).toMatchObject({ ttlMs: 300_000, cacheScope: "public" });
  } finally {
    await client.close();
  }
});

describe("MCP events", () => {
  test("does not exist before 2026-07-28", async ({ mcpUrl, patToken }) => {
    const client = await connectClient(mcpUrl, patToken, LEGACY);
    try {
      await expect(
        client.request({ method: "events/list", params: {} }, z.unknown()),
      ).rejects.toMatchObject({ code: -32601 });
    } finally {
      await client.close();
    }
  });

  test("lists and polls the project events", async ({
    mcpUrl,
    patToken,
    project,
  }) => {
    const client = await connectClient(mcpUrl, patToken, MODERN);
    try {
      const list = await client.request(
        { method: "events/list", params: {} },
        z.object({
          events: z.array(
            z.object({
              name: z.string(),
              delivery: z.array(z.string()),
              inputSchema: z.object({ type: z.literal("object") }).loose(),
              payloadSchema: z.object({ type: z.literal("object") }).loose(),
            }),
          ),
        }),
      );
      expect(list.events.map((event) => event.name)).toEqual([
        "activity.summarized",
        "build.completed",
        "build.reviewed",
        "deployment.created",
        "deployment.ready",
        "test.regressed",
      ]);
      expect(
        list.events.every((event) => event.delivery.join() === "poll"),
      ).toBe(true);

      const PollResultSchema = z.object({
        events: z.array(z.object({ eventId: z.string() }).loose()),
        cursor: z.string(),
        truncated: z.boolean(),
        hasMore: z.boolean(),
        nextPollMs: z.number(),
      });
      const poll = ({
        name = "build.completed",
        project = "awesome-project",
        cursor,
      }: {
        name?: string;
        project?: string;
        cursor?: string | null;
      }) =>
        client.request(
          {
            method: "events/poll",
            params: {
              name,
              arguments: { owner: "jane-doe", project },
              ...(cursor !== undefined && { cursor }),
            },
          },
          PollResultSchema,
        );

      const start = await poll({ cursor: null });
      expect(start.events).toEqual([]);
      // Leaving the cursor out means the same as null.
      expect(await poll({})).toEqual(start);

      const event = await factory.ProjectEvent.create({
        projectId: project.id,
      });
      const next = await poll({ cursor: start.cursor });
      expect(next.events).toEqual([
        {
          eventId: event.id,
          name: "build.completed",
          timestamp: new Date(event.createdAt).toISOString(),
          data: { build: { id: "1" } },
        },
      ]);
      expect(next.nextPollMs).toBeGreaterThan(0);

      await expect(
        poll({ name: "build.deleted", cursor: null }),
      ).rejects.toMatchObject({ code: -32023 });
      await expect(
        poll({ project: "unknown", cursor: null }),
      ).rejects.toMatchObject({ code: -32023 });
    } finally {
      await client.close();
    }
  });
});
