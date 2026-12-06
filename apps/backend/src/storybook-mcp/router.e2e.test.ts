// Before the handlers: loaded first, they close an import cycle that leaves
// the models' relations undefined, here and in the files run after this one
// in the worker.
import "@/database/models";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { invariant } from "@argos/util/invariant";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import express from "express";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import { createDeployment } from "@/api/handlers/createDeployment";
import { finalizeDeployment } from "@/api/handlers/finalizeDeployment";
import { createTestHandlerApp } from "@/api/test-util";
import { getAuthPayloadFromOAuthAccessToken } from "@/auth/oauth-access-token";
import config from "@/config";
import {
  Deployment,
  DeploymentAlias,
  OAuthClient,
  OAuthGrant,
  OAuthGrantAccount,
  type Account,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { checkIsKnownResource } from "@/oauth/known-resource";
import {
  getApiResourceUrl,
  getMcpResourceUrl,
  getStorybookMcpResourceUrl,
} from "@/oauth/metadata";
import type { OAuthScope } from "@/oauth/scopes";
import { issueTokens } from "@/oauth/tokens";
import { uploadFileWithPostUrl } from "@/storage/testing";

import { storybookMcpRouter } from "./router";

const deployApp = createTestHandlerApp(createDeployment, finalizeDeployment);

const app = express();
app.use("/storybook-mcp/:host", storybookMcpRouter);

// A components manifest as Storybook 11 writes it, with the docgen of the
// component in a file the manifest references.
const STORYBOOK_FILES = {
  "index.html": "<!doctype html><title>Storybook</title>",
  "manifests/components.json": JSON.stringify({
    v: 1,
    components: {
      "ui-badge": {
        id: "ui-badge",
        name: "Badge",
        docgen: { $ref: "../services/core/docgen/ui-badge.json" },
        stories: [
          {
            id: "ui-badge--default",
            name: "Default",
            snippet: "const Default = () => <Badge>12</Badge>;",
          },
        ],
      },
    },
  }),
  "services/core/docgen/ui-badge.json": JSON.stringify({
    description: "A small count.",
    import: "import { Badge } from '@argos/ui';",
  }),
};

beforeAll(() => {
  z.globalRegistry.clear();
});

/** Deploy files the way the CLI does, and return the host serving them. */
async function deploy(files: Record<string, string>): Promise<string> {
  const entries = Object.entries(files).map(([path, content]) => {
    const bytes = Buffer.from(content);
    return {
      path,
      bytes,
      hash: createHash("sha256").update(bytes).digest("hex"),
      contentType: path.endsWith(".json") ? "application/json" : "text/html",
    };
  });
  const created = await request(deployApp)
    .post("/deployments")
    .set("Authorization", "Bearer the-storybook-token")
    .send({
      commit: "a".repeat(40),
      branch: "storybook",
      files: entries.map(({ bytes, ...entry }) => ({
        path: entry.path,
        hash: entry.hash,
        contentType: entry.contentType,
        size: bytes.length,
      })),
    })
    .expect(201);
  const { deploymentId, uploadFiles } = z
    .object({
      deploymentId: z.string(),
      uploadFiles: z.array(
        z.object({
          hash: z.string(),
          postUrl: z.string(),
          fields: z.record(z.string(), z.string()),
        }),
      ),
    })
    .parse(created.body);
  for (const upload of uploadFiles) {
    const entry = entries.find((entry) => entry.hash === upload.hash);
    invariant(entry, "Argos asked for a file the deployment does not have");
    await uploadFileWithPostUrl(upload, entry.bytes, entry.contentType);
  }
  const finalized = await request(deployApp)
    .post(`/deployments/${deploymentId}/finalize`)
    .set("Authorization", "Bearer the-storybook-token")
    .expect(200);
  const [deployment, branchAlias] = await Promise.all([
    Deployment.query().findById(deploymentId),
    DeploymentAlias.query().findOne({ deploymentId, type: "branch" }),
  ]);
  invariant(deployment?.slug, "A deployment served by Argos has a slug");
  invariant(branchAlias, "Finalize gives a deployment its branch alias");
  // What the CLI prints: the branch URL, which follows the next deployments.
  expect(finalized.body.storybookMcpUrl).toBe(
    "manifests/components.json" in files
      ? getStorybookMcpResourceUrl(
          `${branchAlias.alias}.${config.get("deployments.baseDomain")}`,
        )
      : null,
  );
  return `${deployment.slug}.${config.get("deployments.baseDomain")}`;
}

async function createOAuthAccessToken(input: {
  userAccount: Account;
  scopes: OAuthScope[];
  resource: string | null;
}) {
  invariant(input.userAccount.userId, "A user account has a user");
  const client = await OAuthClient.query().insertAndFetch({
    clientId: randomUUID(),
    clientName: "Test MCP Client",
    redirectUris: ["http://localhost/callback"],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    tokenEndpointAuthMethod: "none",
    isFirstParty: false,
    verified: false,
    knownAppId: null,
  });
  const grant = await OAuthGrant.query().insertAndFetch({
    userId: input.userAccount.userId,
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

function rpc(host: string, token: string | null) {
  let req = request(app)
    .post(`/storybook-mcp/${host}/mcp`)
    .set("Accept", "application/json, text/event-stream")
    .set("Content-Type", "application/json");
  if (token) {
    req = req.set("Authorization", `Bearer ${token}`);
  }
  return req.send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
}

const test = base.extend<{
  userAccount: Account;
  project: Project;
  host: string;
  mcpUrl: (host: string) => URL;
}>({
  userAccount: async ({}, use) => {
    await setupDatabase();
    await use(await factory.UserAccount.create());
  },
  project: async ({ userAccount }, use) => {
    const project = await factory.Project.create({
      accountId: userAccount.id,
      private: true,
    });
    await factory.createProjectToken({
      projects: [project],
      token: "the-storybook-token",
    });
    await use(project);
  },
  host: async ({ project: _project }, use) => {
    await use(await deploy(STORYBOOK_FILES));
  },
  mcpUrl: async ({}, use) => {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    invariant(typeof address === "object" && address, "server not listening");
    await use(
      (host) =>
        new URL(`http://127.0.0.1:${address.port}/storybook-mcp/${host}/mcp`),
    );
    await new Promise((resolve) => server.close(resolve));
  },
});

async function readComponentDocs(url: URL, token: string | null) {
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: token
        ? { headers: { Authorization: `Bearer ${token}` } }
        : {},
    }),
  );
  try {
    const result = await client.callTool({
      name: "docs-show",
      arguments: { id: "ui-badge" },
    });
    return JSON.stringify(result.content);
  } finally {
    await client.close();
  }
}

describe("Storybook MCP", () => {
  test("serves the docs of a public Storybook to anyone, references included", async ({
    project,
    host,
    mcpUrl,
  }) => {
    await project.$query().patch({ deploymentAuth: "public" });
    const docs = await readComponentDocs(mcpUrl(host), null);
    expect(docs).toContain("import { Badge } from '@argos/ui';");
    expect(docs).toContain("A small count.");
  });

  test("asks agents to sign in to a private Storybook", async ({ host }) => {
    const res = await rpc(host, null).expect(401);
    const metadataUrl = `https://${host}/.well-known/oauth-protected-resource/mcp`;
    expect(res.headers["www-authenticate"]).toBe(
      `Bearer resource_metadata="${metadataUrl}", scope="deployments:read"`,
    );

    const metadata = await request(app)
      .get(`/storybook-mcp/${host}/.well-known/oauth-protected-resource/mcp`)
      .expect(200);
    expect(metadata.body).toMatchObject({
      resource: getStorybookMcpResourceUrl(host),
      scopes_supported: ["deployments:read"],
    });
    expect(await checkIsKnownResource(metadata.body.resource)).toBe(true);
    expect(
      await checkIsKnownResource("https://unknown.argos-ci.example/mcp"),
    ).toBe(false);
  });

  test("takes a token issued for the MCP of another deployment", async ({
    userAccount,
    host,
    mcpUrl,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["deployments:read"],
      resource: getStorybookMcpResourceUrl(
        `other.${config.get("deployments.baseDomain")}`,
      ),
    });
    const docs = await readComponentDocs(mcpUrl(host), token);
    expect(docs).toContain("import { Badge } from '@argos/ui';");

    // And nothing else takes it.
    await expect(getAuthPayloadFromOAuthAccessToken(token)).rejects.toThrow(
      "Access token was not issued for this resource",
    );
  });

  test("refuses tokens issued for the other Argos APIs", async ({
    userAccount,
    host,
  }) => {
    for (const resource of [getApiResourceUrl(), getMcpResourceUrl()]) {
      const token = await createOAuthAccessToken({
        userAccount,
        scopes: ["deployments:read"],
        resource,
      });
      const res = await rpc(host, token).expect(401);
      expect(res.headers["www-authenticate"]).toContain(
        'error="invalid_token"',
      );
    }
  });

  // The DNS of a custom domain belongs to its owner, who could collect the
  // tokens agents send there.
  test("takes a token issued for a custom domain on that domain only", async ({
    userAccount,
    host,
  }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["deployments:read"],
      resource: getStorybookMcpResourceUrl("storybook.example.com"),
    });
    await rpc(host, token).expect(401);
  });

  test("asks for the scope a token lacks", async ({ userAccount, host }) => {
    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["projects:read"],
      resource: null,
    });
    const res = await rpc(host, token).expect(403);
    expect(res.headers["www-authenticate"]).toContain(
      'error="insufficient_scope"',
    );
  });

  test("refuses a user who can't view the project", async ({ host }) => {
    const outsider = await factory.UserAccount.create();
    const token = await createOAuthAccessToken({
      userAccount: outsider,
      scopes: ["deployments:read"],
      resource: getStorybookMcpResourceUrl(host),
    });
    await rpc(host, token).expect(403);
  });

  test("leaves deployments without a manifest alone", async ({
    userAccount,
    project: _project,
  }) => {
    const host = await deploy({ "index.html": "<!doctype html>" });
    await request(app)
      .get(`/storybook-mcp/${host}/mcp`)
      .set("Accept", "text/html")
      .expect(302)
      .expect("Location", "/mcp/");
    await request(app)
      .get(`/storybook-mcp/${host}/.well-known/oauth-protected-resource`)
      .expect(302)
      .expect("Location", "/.well-known/oauth-protected-resource/");

    const token = await createOAuthAccessToken({
      userAccount,
      scopes: ["deployments:read"],
      resource: getStorybookMcpResourceUrl(host),
    });
    await rpc(host, token).expect(404);
  });
});
