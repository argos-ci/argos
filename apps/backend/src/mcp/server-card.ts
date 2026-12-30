/**
 * What clients read about the MCP server before connecting to it: the MCP
 * Server Card (SEP-2127) and the AI Catalog that lists it. Both are built from
 * the info the server hands to the SDK, and the e2e test pins the card to what
 * a live server reports, so they cannot drift from it.
 */
import type { RequestHandler } from "express";

import {
  getMcpProtectedResourceMetadataUrl,
  getMcpResourceUrl,
  getMcpServerCardUrl,
} from "@/oauth/metadata";

import { MCP_SERVER_CAPABILITIES, MCP_SERVER_INFO } from "./server";

export const MCP_DOCS_URL = "https://argos-ci.com/docs/agents/mcp-server";

export const SERVER_CARD_MEDIA_TYPE = "application/mcp-server-card+json";

function getServerCard() {
  return {
    $schema:
      "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: `com.argos-ci/${MCP_SERVER_INFO.name}`,
    title: MCP_SERVER_INFO.title,
    // The schema caps it at 100 characters.
    description:
      "Inspect and review Argos visual testing builds, and manage teams, projects and automations.",
    version: MCP_SERVER_INFO.version,
    websiteUrl: "https://argos-ci.com",
    repository: {
      url: "https://github.com/argos-ci/argos",
      source: "github",
    },
    remotes: [{ type: "streamable-http", url: getMcpResourceUrl() }],
  };
}

/**
 * The card in the format of the draft that preceded SEP-2127, at the address
 * that draft gave it (`/.well-known/mcp/server-card.json`), where directories
 * and scanners still look for it.
 */
export function getDraftServerCard() {
  const { $schema: _$schema, ...card } = getServerCard();
  const endpoint = getMcpResourceUrl();
  return {
    ...card,
    documentationUrl: MCP_DOCS_URL,
    serverInfo: MCP_SERVER_INFO,
    endpoint,
    transport: { type: "streamable-http", endpoint },
    remotes: card.remotes.map((remote) => ({
      ...remote,
      authentication: {
        type: "oauth2",
        resourceMetadata: getMcpProtectedResourceMetadataUrl(),
      },
    })),
    capabilities: MCP_SERVER_CAPABILITIES,
  };
}

/** The AI Catalog of the domain, served at `/.well-known/ai-catalog.json`. */
function getAiCatalog() {
  return {
    specVersion: "1.0",
    entries: [
      {
        identifier: `urn:air:argos-ci.com:mcp:${MCP_SERVER_INFO.name}`,
        type: SERVER_CARD_MEDIA_TYPE,
        url: getMcpServerCardUrl(),
      },
    ],
  };
}

function serveDocument(
  type: string,
  getDocument: () => object,
): RequestHandler {
  return (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type(type);
    res.json(getDocument());
  };
}

export const serveServerCard: RequestHandler = serveDocument(
  SERVER_CARD_MEDIA_TYPE,
  getServerCard,
);

export const serveDraftServerCard: RequestHandler = serveDocument(
  "application/json",
  getDraftServerCard,
);

export const serveAiCatalog: RequestHandler = serveDocument(
  "application/ai-catalog+json",
  getAiCatalog,
);
