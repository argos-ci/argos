import type { Request } from "express";
import { describe, expect, it } from "vitest";

import type {
  AuthOAuthPayload,
  AuthPATPayload,
  AuthProjectPayload,
} from "@/auth/payload";

import {
  markMcpRequest,
  parseUserAgentAgentName,
  resolveRequestAgentId,
  resolveRequestClient,
} from "./request";

/** A request carrying just the header the resolver reads. */
function req(userAgent?: string): Request {
  return {
    get: (name: string) =>
      name.toLowerCase() === "user-agent" ? userAgent : undefined,
  } as Request;
}

/** An OAuth payload with only the fields the resolver reads. */
function oauth(input: {
  clientId: string;
  knownAppId: string | null;
}): AuthOAuthPayload {
  return { type: "oauth", ...input } as AuthOAuthPayload;
}

const PAT = { type: "pat" } as AuthPATPayload;
const PROJECT = { type: "project" } as AuthProjectPayload;

describe("parseUserAgentAgentName", () => {
  it.each([
    ["argos-cli/6.7.0 node/22.11.0 agent/claude", "claude"],
    ["argos-cli/6.7.0 agent/custom-agent@2.0", "custom-agent@2.0"],
    ["agent/devin", "devin"],
    ["argos-cli/6.7.0 agent/cursor some-proxy/1.0", "cursor"],
  ])("reads the agent token of %j", (userAgent, expected) => {
    expect(parseUserAgentAgentName(userAgent)).toBe(expected);
  });

  it.each([
    ["no header", undefined],
    ["no agent token", "argos-cli/6.7.0 node/22.11.0"],
    ["a token that only looks like one", "myagent/claude"],
    ["an empty agent token", "argos-cli/6.7.0 agent/"],
    ["a name outside the token grammar", "argos-cli/6.7.0 agent/(claude)"],
  ])("returns null for %s", (_label, userAgent) => {
    expect(parseUserAgentAgentName(userAgent)).toBeNull();
  });
});

describe("resolveRequestAgentId", () => {
  it.each([
    // The slugs `@vercel/detect-agent` returns for its own detections.
    ["claude", "claude-code"],
    ["codex", "openai-codex"],
    ["cursor-cli", "cursor"],
    ["gemini", "gemini-cli"],
    // Versioned names: `_` is what Claude Code actually puts in `AI_AGENT`,
    // `@` is what the convention documents.
    ["claude-code_2-1-227_agent", "claude-code"],
    ["devin@1", "devin"],
  ])("resolves the reported name %j to %j", (reported, expected) => {
    expect(
      resolveRequestAgentId(req(`argos-cli/6.7.0 agent/${reported}`), PAT),
    ).toBe(expected);
  });

  it("keeps an unrecognized agent as an agent", () => {
    expect(
      resolveRequestAgentId(req("argos-cli/6.7.0 agent/homemade"), PAT),
    ).toBe("unknown");
  });

  it("prefers the reported agent over the OAuth client", () => {
    expect(
      resolveRequestAgentId(
        req("argos-cli/6.7.0 agent/cursor"),
        oauth({ clientId: "argos-cli", knownAppId: "argos-cli" }),
      ),
    ).toBe("cursor");
  });

  it("resolves a well-known MCP client from its OAuth registration", () => {
    expect(
      resolveRequestAgentId(
        req("node"),
        oauth({ clientId: "oc_abc", knownAppId: "claude-code" }),
      ),
    ).toBe("claude-code");
  });

  it("treats an unrecognized OAuth client as an agent", () => {
    expect(
      resolveRequestAgentId(
        req("node"),
        oauth({ clientId: "oc_abc", knownAppId: null }),
      ),
    ).toBe("unknown");
  });

  it("does not take the CLI itself for an agent", () => {
    expect(
      resolveRequestAgentId(
        req("argos-cli/6.7.0 node/22.11.0"),
        oauth({ clientId: "argos-cli", knownAppId: "argos-cli" }),
      ),
    ).toBeNull();
  });

  it.each([
    ["a personal access token", PAT],
    ["a project token", PROJECT],
    ["no authentication", null],
  ])("resolves no agent for %s without an agent token", (_label, auth) => {
    expect(resolveRequestAgentId(req("Mozilla/5.0"), auth)).toBeNull();
  });
});

describe("resolveRequestClient", () => {
  function mcp(userAgent?: string): Request {
    const request = req(userAgent);
    markMcpRequest(request);
    return request;
  }

  it.each([
    [
      "an MCP tool call",
      mcp("node"),
      oauth({ clientId: "oc_abc", knownAppId: "claude" }),
      { source: "mcp", agent: "claude" },
    ],
    [
      "the CLI driven by an agent",
      req("argos-cli/6.7.0 node/22.11.0 agent/claude"),
      PAT,
      { source: "cli", agent: "claude-code" },
    ],
    [
      "the CLI signed in through OAuth",
      req("node"),
      oauth({ clientId: "argos-cli", knownAppId: "argos-cli" }),
      { source: "cli", agent: null },
    ],
    [
      "a script with a personal access token",
      req("curl/8.7.1"),
      PAT,
      { source: null, agent: null },
    ],
  ])("resolves %s", (_label, request, auth, expected) => {
    expect(resolveRequestClient(request, auth)).toEqual(expected);
  });
});
