/**
 * The MCP server itself: registers the derived tool definitions and routes
 * tool calls through the dispatch layer.
 *
 * Tools are registered with their Zod schemas: the SDK converts them to JSON
 * Schema for `tools/list` and validates arguments and structured results, so
 * MCP clients get the exact same validation the REST API applies.
 */
import { invariant } from "@argos/util/invariant";
import { isRecord } from "@argos/util/isRecord";
import {
  McpServer,
  type McpRequestContext,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import type { z } from "zod";

import { SHARED_CACHE_HINT } from "./cache";
import { callTool } from "./dispatch";
import { createEventsExtension } from "./events";
import { typeEveryArgument } from "./input-schema";
import { skillsExtension } from "./skills";
import { mcpTools } from "./tools";

const MCP_INSTRUCTIONS = `Argos is a visual testing platform: CI uploads screenshots as "builds", Argos diffs them against a baseline, and users review and approve or reject the detected changes.

Call "getMe" first: it returns the authenticated user and the accounts (personal and teams) you can access, whose slugs are the "owner" used by the other tools.

Projects are identified by an "owner" (account slug) and a "project" (project name), as in the URL https://app.argos-ci.com/{owner}/{project}. Builds are identified by their per-project "buildNumber". List endpoints are paginated with "page" and "perPage" arguments.`;

/**
 * The implementation info the server reports on `initialize`. The Server Card
 * (`server-card.ts`) is built from it, so the discovery document can never
 * disagree with the running server.
 */
export const MCP_SERVER_INFO = {
  name: "argos",
  title: "Argos",
  version: "2.0.0",
} as const;

/**
 * Nothing ever notifies a change to the tool or resource lists, and
 * advertising `listChanged` makes 2026-07-28 clients hold a
 * `subscriptions/listen` stream open for notifications that never come. Also
 * embedded in the draft Server Card.
 */
export const MCP_SERVER_CAPABILITIES = {
  tools: { listChanged: false },
  resources: { listChanged: false },
} as const;

/**
 * Create an MCP server bound to the caller's authorization. One instance per
 * request (the transport is stateless), for the protocol era of that request.
 */
export function createMcpServer(context: {
  authorization: string;
  era: McpRequestContext["era"];
}): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, {
    instructions: MCP_INSTRUCTIONS,
    capabilities: MCP_SERVER_CAPABILITIES,
    extensions: [
      skillsExtension,
      // Events are defined for the 2026-07-28 revision and later only.
      ...(context.era === "modern"
        ? [createEventsExtension(context.authorization)]
        : []),
    ],
    cacheHints: {
      "server/discover": SHARED_CACHE_HINT,
      "tools/list": SHARED_CACHE_HINT,
      "resources/list": SHARED_CACHE_HINT,
      "resources/templates/list": SHARED_CACHE_HINT,
    },
  });

  for (const tool of mcpTools) {
    server.registerTool(
      tool.name,
      {
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        inputSchema: validateOnly(tool.inputSchema),
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
        annotations: tool.annotations,
      },
      (args) => callTool(tool, args, context.authorization),
    );
  }

  return server;
}

/**
 * Validate tool arguments against the API's Zod schema, but hand the tool the
 * arguments as the client sent them. Dispatch turns them back into a REST
 * request that the API parses again, and a parsed value does not always
 * survive the trip: a `Date` stringifies to a format the API rejects, and a
 * comma-separated list split into an array becomes a repeated parameter.
 *
 * The JSON Schema it advertises gives every argument a `type`
 * ({@link typeEveryArgument}).
 */
function validateOnly(
  schema: z.ZodObject,
): StandardSchemaWithJSON<Record<string, unknown>> {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        ...standard.jsonSchema,
        input: (options) =>
          typeEveryArgument(standard.jsonSchema.input(options)),
      },
      validate: async (value) => {
        const result = await standard.validate(value);
        if (result.issues) {
          return result;
        }
        invariant(isRecord(value), "tool arguments are not an object");
        return { value };
      },
    },
  };
}
