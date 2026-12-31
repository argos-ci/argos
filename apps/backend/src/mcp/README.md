# MCP Server

The Argos MCP server exposes the public REST API to AI agents over the
[Model Context Protocol](https://modelcontextprotocol.io). It is served on its
own subdomain (`config.mcp.baseUrl`, `https://mcp.argos-ci.com` in production)
and authenticates with **personal access tokens** and **OAuth 2.1 access
tokens** (see `src/oauth/README.md`). Project tokens are rejected.

## Architecture: derived from OpenAPI

There is **no per-endpoint MCP code**. The whole surface is derived from the
OpenAPI document and dispatched through the existing API stack:

1. **Derivation** (`tools.ts`) — at module load, every operation in
   `api/schema.ts` whose `security` accepts a personal access token or OAuth
   (`isMcpEligible` in `eligibility.ts`) becomes a tool: name = `operationId`,
   input schema = merged path + query + body Zod schemas, output schema = the
   2xx response schema, stripped of its OpenAPI component id (with it, the JSON
   Schema root is a `$ref`, and MCP requires an object root). Project-token-only
   CI operations, `x-internal` and public operations are excluded. The
   generated OpenAPI document stamps eligible operations with `x-gitbook-mcp`
   using the same predicate, so docs and tools can never disagree.
2. **Registration** (`server.ts`) — tools are registered on an SDK `McpServer`
   with their Zod schemas; the SDK converts them to JSON Schema for
   `tools/list` and validates arguments and structured results. Tools receive
   the arguments as the client sent them, not the Zod output: dispatch
   re-serializes them for the API, which parses them itself. Every argument
   of the advertised input schema has a `type` (`input-schema.ts`): Zod
   writes a schema with a component id as a `$ref` and a union as a bare
   `anyOf`, and the Claude connectors directory flags both.
3. **Dispatch** (`dispatch.ts`) — a tool call becomes an HTTP request to a
   private loopback server running the `openAPIRouter`, forwarding the
   caller's bearer. Validation, authentication, **scope enforcement**,
   serialization and error formatting are the API's own; API errors surface
   verbatim as `isError` tool results.
4. **Transport** (`router.ts`) — stateless Streamable HTTP at `POST /`,
   through the SDK's `createMcpHandler`: 2026-07-28 clients carry their
   protocol version on every request, 2025-era clients open with `initialize`,
   and both get a fresh server per request from the same factory. Browsers
   hitting `GET /` are redirected to the documentation.

Adding a REST endpoint automatically adds the MCP tool. The unit test
snapshot in `tools.test.ts` locks the tool surface; adding an endpoint updates
that snapshot, which is the only MCP touchpoint in review. The docs list every
tool in argos-ci/docs (`docs/agents/mcp-tools.md`), generated from the OpenAPI
document: see "MCP tools" in the root `AGENTS.md` to update it.

### Annotations

`title` is the operation summary. `readOnlyHint` is true for `GET`.
`destructiveHint` is true for `DELETE`, `PATCH` and `PUT`, which erase or
overwrite data, and for a `POST` flagged with `"x-mcp": { destructive: true }`:
one that overwrites something, revokes access, cancels something, or sends
something that cannot be recalled (reset the invite link, dismiss a review,
transfer a project, send invites). Toggles, such as resolving a thread, are not
destructive. `openWorldHint` is true for an operation flagged with
`"x-mcp": { openWorld: true }`: one that reaches outside Argos, such as an
email or webhook address the caller picks, a pull request or a public link. The
Claude and ChatGPT directories check these hints against what each tool does.

### `x-mcp` operation extension

Operations can opt out or customize their projection:

```ts
"x-mcp": {
  enabled?: boolean;
  name?: string;
  description?: string;
  destructive?: boolean;
  openWorld?: boolean;
}
```

No operation needs it by default — eligibility is computed from `security`.

## Events

The server implements the events extension (`io.modelcontextprotocol/events`,
SEP-3415) in `events.ts`. `events/list` describes the event types from the
same registry as webhooks and the OpenAPI `webhooks` section
(`api/schema/primitives/event.ts`). `events/poll` reads the REST events feed
(`GET /projects/{owner}/{project}/events`) through the dispatch layer, so
access checks are the API's own, and maps each item to an `EventOccurrence`
(`id` → `eventId`, `type` → `name`). Only the `poll` delivery mode is
offered: `push` needs a stream held open per subscription, which the
stateless transport does not keep, and `webhook` overlaps the webhooks teams
configure in their settings. The extension is defined for the 2026-07-28
revision and later, so a 2025-era client neither sees nor reaches it.

The SDK's own `EventsExtension` does not fit: it hands a check the caller's name
rather than the request, whose bearer the API needs, keeps a lease per poller in
the memory of one process, and drops the events stored before a payload schema
changed.

## Skills

The server implements the skills extension (`io.modelcontextprotocol/skills`,
SEP-2640) in `skills.ts`, on the SDK's `SkillsExtension`. It serves the skills
`npx skills add` installs (`src/skills/registry.ts`): `skills/list` and
`skills/get` describe each skill with the digest of its files, which clients
read as `skill://<skill>/<file>` resources. A skill breaking the
[Agent Skills](https://agentskills.io/specification) rules, such as a
description over 1024 characters, is left out of `skills/list` with a warning
in the logs, because clients refuse it. Its files stay readable as resources.

## Caching

2026-07-28 results carry a `ttlMs` and a `cacheScope`. The tools, the skills and
the server's description are the same for every caller, so they go out as
`public` for five minutes (`cache.ts`). A tool whose presence depends on the
caller would have to drop that hint on `tools/list`.

## Authentication and audience

- Requests without a valid PAT/OAuth bearer get `401` +
  `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource", scope="…"`,
  plus `error="invalid_token"` when they carried a bearer. It triggers the MCP
  client authorization flow (discovery → metadata document or Dynamic Client
  Registration → consent, see `src/oauth/README.md`).
- The MCP server is its own OAuth resource (RFC 8707 audience,
  `getMcpResourceUrl()`). It accepts tokens bound to the MCP resource or to
  the REST API resource; the public REST API keeps accepting only its own
  audience (`markAcceptedOAuthResources` in `auth/oauth-access-token.ts`).
- OAuth scopes are enforced per tool call by the API layer
  (`assertOAuthScopes`); scope failures come back as `isError` tool results,
  not HTTP 401s, so clients don't needlessly re-authenticate.
- The rate limit (`api.rateLimit`) is counted per credential — OAuth grant or
  personal access token — because hosted connectors call for all their users
  from a few shared IPs. Only requests that fail to authenticate are counted
  per IP.

## Agent attribution

A tool call carries the user's own credentials, so what it writes is otherwise
indistinguishable from what that person typed. `src/agent/request.ts` resolves
the acting agent from the OAuth client behind the token — its `knownAppId` when
the curated registry recognizes it, `unknown` otherwise, since a client that
isn't the first-party CLI is an agent by construction here. Comments store the
result and the UI marks them (see `src/agent/registry.ts`). The CLI carries the
same information in a `User-Agent` `agent/<name>` token instead.

## Discovery

`server-card.ts` builds what clients read before they connect:

- `GET /server-card` on the MCP origin: the
  [Server Card](https://github.com/modelcontextprotocol/ext-server-card)
  (SEP-2127), with the server's name, version and endpoint.
- `GET /.well-known/ai-catalog.json` on the MCP and app origins: the AI Catalog
  that leads to the card. `argos-ci.com/.well-known/*` redirects to the app
  origin.
- `GET /.well-known/mcp/server-card.json` on both: the card in its draft format,
  which directories and scanners still look for.

They are built from the `MCP_SERVER_INFO` and `MCP_SERVER_CAPABILITIES` objects
the server hands to the SDK, and the e2e test checks the cards against what a
live client sees on both protocol eras, so they cannot drift from the running
server.

## Local development

The `mcp` subdomain must resolve to the backend (like `api` and `app`):
add `mcp.argos-ci.dev` to `/etc/hosts` alongside the other Argos hosts.
Requests need `Accept: application/json, text/event-stream` (MCP spec,
enforced by the SDK transport).

```sh
claude mcp add --transport http argos https://mcp.argos-ci.dev:4001
```
