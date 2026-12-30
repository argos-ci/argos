import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import express from "express";
import request from "supertest";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { createMcpServer } from "../mcp/server";
import { buildDiscoveryIndex, getSkills, resetSkillsCache } from "./registry";
import { installSkillsRoutes } from "./router";

const TREE = {
  tree: [
    { path: "README.md", type: "blob" }, // outside skills/ — ignored
    { path: "skills/argos-cli/SKILL.md", type: "blob" },
    { path: "skills/argos-cli/agents/openai.yaml", type: "blob" },
    { path: "skills/argos-pr-review", type: "tree" }, // dir entry — ignored
    { path: "skills/argos-pr-review/SKILL.md", type: "blob" },
    { path: "skills/argos-pr-review/references/flaky-fixes.md", type: "blob" },
    { path: "skills/argos-pr-review/references/baseline.md", type: "blob" },
    { path: "skills/no-skill-md/notes.txt", type: "blob" }, // no SKILL.md — dropped
  ],
};

const FILES: Record<string, string> = {
  "argos-cli/SKILL.md":
    "---\nname: argos-cli\ndescription: Operate Argos from the CLI.\n---\n# Argos CLI",
  "argos-cli/agents/openai.yaml": "interface: {}",
  "argos-pr-review/SKILL.md":
    "---\nname: argos-pr-review\ndescription: >\n  Review Argos visual\n  regression builds.\n---\n# Argos PR Review",
  "argos-pr-review/references/baseline.md": "# Baseline",
  "argos-pr-review/references/flaky-fixes.md": "# Flaky fixes",
};

function mockResponse(
  body: unknown,
  { status = 200 }: { status?: number } = {},
): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
  });
}

function stubFetch(impl: (url: string) => Response) {
  const fn = vi.fn(async (url: unknown) => impl(String(url)));
  vi.stubGlobal("fetch", fn);
  return fn;
}

const happyFetch = (url: string): Response => {
  if (url.startsWith("https://api.github.com/")) {
    return mockResponse(TREE);
  }
  const content = FILES[url.split("/main/skills/")[1] ?? ""];
  return content === undefined
    ? mockResponse("", { status: 404 })
    : mockResponse(content);
};

/** The skills with the paths of their files, without the contents. */
async function listSkills() {
  return buildDiscoveryIndex(await getSkills()).skills;
}

beforeEach(() => {
  resetSkillsCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getSkills", () => {
  it("enumerates the repo, parses frontmatter, and orders files", async () => {
    stubFetch(happyFetch);
    expect(await listSkills()).toEqual([
      {
        name: "argos-cli",
        description: "Operate Argos from the CLI.",
        files: ["SKILL.md", "agents/openai.yaml"],
      },
      {
        name: "argos-pr-review",
        // A folded (`>`) YAML scalar is joined and trimmed.
        description: "Review Argos visual regression builds.",
        files: [
          "SKILL.md",
          "references/baseline.md",
          "references/flaky-fixes.md",
        ],
      },
    ]);
  });

  it("caches so the tree is fetched once", async () => {
    const fetchMock = stubFetch(happyFetch);
    await getSkills();
    await getSkills();
    const treeCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).startsWith("https://api.github.com/"),
    );
    expect(treeCalls).toHaveLength(1);
  });

  it("serves the last good value when a refresh fails (stale-while-error)", async () => {
    vi.useFakeTimers();
    try {
      stubFetch(happyFetch);
      const first = await getSkills();
      expect(first).toHaveLength(2);

      // Past the TTL, GitHub is down — the cached value is still returned.
      vi.advanceTimersByTime(31 * 60 * 1000);
      stubFetch(() => mockResponse("", { status: 503 }));
      expect(await getSkills()).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never caches a skill missing a file", async () => {
    stubFetch((url) =>
      url.endsWith("/baseline.md")
        ? mockResponse("", { status: 503 })
        : happyFetch(url),
    );
    await expect(getSkills()).rejects.toThrow(/baseline\.md.*503/);

    stubFetch(happyFetch);
    expect(await listSkills()).toHaveLength(2);
  });
});

describe("buildDiscoveryIndex", () => {
  it("produces the legacy digest-free index shape", () => {
    const index = buildDiscoveryIndex([
      {
        name: "argos-cli",
        description: "d",
        files: new Map([["SKILL.md", Buffer.from("")]]),
      },
    ]);
    expect(index).toEqual({
      skills: [{ name: "argos-cli", description: "d", files: ["SKILL.md"] }],
    });
  });
});

describe("well-known routes", () => {
  const app = express();
  const router = express.Router();
  installSkillsRoutes(router);
  app.use(router);

  beforeEach(() => {
    stubFetch(happyFetch);
  });

  it("serves the discovery index at both prefixes", async () => {
    for (const prefix of ["/.well-known/agent-skills", "/.well-known/skills"]) {
      const res = await request(app).get(`${prefix}/index.json`);
      expect(res.status).toBe(200);
      expect(res.body.skills.map((s: { name: string }) => s.name)).toEqual([
        "argos-cli",
        "argos-pr-review",
      ]);
    }
  });

  it("redirects a declared skill file to the repo raw URL", async () => {
    const res = await request(app).get(
      "/.well-known/agent-skills/argos-pr-review/references/baseline.md",
    );
    expect(res.status).toBe(302);
    expect(res.headers["location"]).toBe(
      "https://raw.githubusercontent.com/argos-ci/argos-javascript/main/skills/argos-pr-review/references/baseline.md",
    );
  });

  it("404s a file the skill does not declare (allowlist, no open redirect)", async () => {
    const res = await request(app).get(
      "/.well-known/agent-skills/argos-cli/references/secret.md",
    );
    expect(res.status).toBe(404);
  });

  it("404s an unknown skill", async () => {
    const res = await request(app).get(
      "/.well-known/agent-skills/nope/SKILL.md",
    );
    expect(res.status).toBe(404);
  });
});

describe("MCP skills extension", () => {
  async function connect() {
    const server = createMcpServer({
      authorization: "Bearer test",
      era: "legacy",
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    onTestFinished(async () => {
      await client.close();
      await server.close();
    });
    return { client, skills: new SkillsClient(client) };
  }

  it("lists the skills and serves their files", async () => {
    const fetchMock = stubFetch(happyFetch);
    const { client, skills } = await connect();
    // Server creation is lazy: the skills repo is only contacted once a client
    // actually asks for the skills.
    expect(fetchMock).not.toHaveBeenCalled();

    const listing = await skills.list();
    expect(listing.skills.map((skill) => skill.uri)).toEqual([
      "skill://argos-cli/SKILL.md",
      "skill://argos-pr-review/SKILL.md",
    ]);
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).toEqual(
      listing.skills.map((skill) => skill.uri),
    );

    // The client checks each file against the digest its entry declares.
    const { skill } = await skills.get("skill://argos-pr-review/SKILL.md");
    expect(await skills.read(skill)).toMatchObject({
      verified: true,
      mimeType: "text/markdown",
      body: "# Argos PR Review",
    });
    expect(await skills.read(skill, "references/baseline.md")).toMatchObject({
      verified: true,
      text: "# Baseline",
    });
  });

  it("answers an unknown skill or file as invalid params", async () => {
    stubFetch(happyFetch);
    const { client, skills } = await connect();
    await expect(skills.get("skill://nope/SKILL.md")).rejects.toMatchObject({
      code: -32602,
    });
    await expect(
      client.readResource({ uri: "skill://argos-cli/nope.md" }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it("leaves out a skill clients would refuse", async () => {
    stubFetch((url) =>
      url.endsWith("/argos-cli/SKILL.md")
        ? mockResponse(
            `---\nname: argos-cli\ndescription: ${"a".repeat(1025)}\n---\n# Argos CLI`,
          )
        : happyFetch(url),
    );
    const { skills } = await connect();
    const listing = await skills.list();
    expect(listing.skills.map((skill) => skill.uri)).toEqual([
      "skill://argos-pr-review/SKILL.md",
    ]);
  });

  it("lists no resources when GitHub is down", async () => {
    stubFetch(() => mockResponse("", { status: 503 }));
    const { client } = await connect();
    expect((await client.listResources()).resources).toEqual([]);
  });
});
