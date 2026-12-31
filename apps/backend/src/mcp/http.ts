/**
 * HTTP plumbing shared by the MCP servers: the Argos MCP (`router.ts`) and
 * the Storybook MCP of deployments (`src/storybook-mcp/`).
 */
import { invariant } from "@argos/util/invariant";
import cors from "cors";
import type { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

import type { AuthOAuthPayload, AuthPATPayload } from "@/auth/payload";
import config from "@/config";
import { serializeScopes, type OAuthScope } from "@/oauth/scopes";
import { createRedisStore } from "@/util/rate-limit";

// Permissive CORS is intentional: MCP endpoints are public APIs consumed by
// arbitrary MCP clients, authenticated with bearer tokens and no cookies, the
// same policy as the /oauth/* endpoints.
export const mcpCors = cors({
  origin: "*",
  exposedHeaders: ["WWW-Authenticate", "Mcp-Session-Id", "ETag"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Last-Event-ID",
    "Mcp-Session-Id",
    "Mcp-Protocol-Version",
    "Mcp-Method",
    "Mcp-Name",
    "If-None-Match",
  ],
});

/**
 * The `WWW-Authenticate` value that starts the authorization flow of an MCP
 * client, or has it ask the user for a missing scope. `error` is for a request
 * that carried a token (RFC 6750 §3.1): without one, `null`.
 */
export function getBearerChallenge(input: {
  error: "invalid_token" | "insufficient_scope" | null;
  resourceMetadataUrl: string;
  scopes: readonly OAuthScope[];
}): string {
  const params = [
    ...(input.error ? [`error="${input.error}"`] : []),
    `resource_metadata="${input.resourceMetadataUrl}"`,
    `scope="${serializeScopes(input.scopes)}"`,
  ];
  return `Bearer ${params.join(", ")}`;
}

/** The rate-limit budget of a user's credential. */
export function getMcpRateLimitKey(
  auth: AuthPATPayload | AuthOAuthPayload,
): string {
  return auth.type === "oauth"
    ? `oauth-grant:${auth.grantId}`
    : `pat:${auth.tokenId}`;
}

/**
 * Identify the caller before rate-limiting, because the limiter needs to know
 * who is calling: hosted connectors (claude.ai, ChatGPT, Grok Build) serve all
 * their users from a handful of egress IPs, and a budget per IP would be shared
 * by every one of those users.
 *
 * An identified caller gets a budget per credential, from `getKey`. Anything
 * else is budgeted by IP, which is what bounds a client retrying a dead token.
 */
export function createMcpRateLimiter(input: {
  name: string;
  getKey: (req: Request) => string | null;
}) {
  return rateLimit({
    windowMs: config.get("api.rateLimit.window"),
    limit: config.get("api.rateLimit.limit"),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: createRedisStore(input.name),
    keyGenerator: (req) => {
      const key = input.getKey(req);
      if (key) {
        return key;
      }
      invariant(req.ip, "MCP request without a remote address");
      return ipKeyGenerator(req.ip);
    },
  });
}
