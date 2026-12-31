# OAuth 2.1 Authorization Server

Argos is its own OAuth 2.1 **Authorization Server** (AS) and **Resource Server**
(RS). This powers the CLI login and the MCP server (`src/mcp/`), following the
[MCP authorization spec](https://modelcontextprotocol.io/docs/tutorials/security/authorization.md).

Tokens are **opaque and hashed at rest** (like personal access tokens and
sessions — no JWT). Every request re-validates the token's account scope against
the user's current membership, so an OAuth scope can only ever _narrow_ what the
authenticated user is already allowed to do.

## Endpoints

The AS lives on the app origin (`config.server.url`). There are three RSs: the
REST API (`config.api.baseUrl` + `/v2`), the MCP server (`config.mcp.baseUrl`,
see `src/mcp/README.md`), and the Storybook MCP of each deployment
(`https://<deployment host>/mcp`, see `src/storybook-mcp/router.ts`), each
serving its own Protected Resource Metadata.

A Storybook MCP advertises only `deployments:read`, and the REST API and the
Argos MCP leave that scope out of theirs. A token issued for the Storybook MCP
of one deployment works on every deployment its user can view, and on nothing
else: the resource servers check the audience.

| Endpoint                                          | Purpose                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `GET  /.well-known/oauth-authorization-server`    | AS metadata (RFC 8414)                                             |
| `GET  {api}/.well-known/oauth-protected-resource` | Protected Resource Metadata (RFC 9728)                             |
| `GET  {mcp}/.well-known/oauth-protected-resource` | Protected Resource Metadata of the MCP server (RFC 9728)           |
| `GET  /oauth/authorize`                           | Consent screen (SPA; `apps/frontend/src/pages/OAuthAuthorize.tsx`) |
| `POST /oauth/token`                               | `authorization_code` + `refresh_token`                             |
| `POST /oauth/register`                            | Dynamic Client Registration (RFC 7591)                             |
| `POST /oauth/introspect`                          | Token introspection (RFC 7662)                                     |
| `POST /oauth/revoke`                              | Token revocation (RFC 7009)                                        |

Every redirect back to a client, refusals included, carries the issuer as `iss`
(RFC 9207), so a client talking to several authorization servers can tell their
responses apart.

PKCE (`S256`) is **mandatory**. Access tokens are short-lived (1h); refresh
tokens rotate and reuse of a rotated token revokes the whole grant.

## Scopes

See `scopes.ts`. Medium-grained `resource:action`: `profile`, `projects:read`,
`projects:write`, `deployments:read`, `builds:write`, `reviews:write`,
`comments:read`, `comments:write`, `media:read`, `media:write`,
`account:admin`. Consent also binds the token to the specific organizations the
user selects.

Each scope has a level — `read`, `write` or `admin` — and the consent screen
offers one preset per level ("Read only", "Read and write", "Admin"), each
granting every requested scope up to it, plus a "Custom" choice of individual
scopes. The browser remembers the last choice per user and application.

A request without a `scope`, such as the one ChatGPT sends when it connects a
plugin, offers every scope the REST API and the Argos MCP advertise.

## CLI login (loopback authorization-code + PKCE, RFC 8252)

Implemented in the **separate CLI repo**; the AS side is here. The CLI is the
first-party public client `argos-cli` (no secret), seeded by migration
`20260714130000_seed-argos-cli-oauth-client.js`.

1. CLI generates a `code_verifier` + `code_challenge` (S256), starts a local
   server on an ephemeral port, and opens the browser to:
   ```
   {server.url}/oauth/authorize?response_type=code&client_id=argos-cli
     &redirect_uri=http://127.0.0.1:<port>/callback
     &scope=profile%20projects:read&state=<random>&code_challenge=<challenge>
     &code_challenge_method=S256
   ```
   Loopback redirect URIs match `argos-cli` regardless of port.
2. The user logs in (if needed), picks organizations, and approves. The browser
   is redirected to
   `http://127.0.0.1:<port>/callback?code=<code>&iss=<issuer>&state=<state>`.
3. The CLI verifies `state`, then exchanges the code:
   ```
   POST {server.url}/oauth/token
   grant_type=authorization_code&code=<code>
     &redirect_uri=http://127.0.0.1:<port>/callback
     &client_id=argos-cli&code_verifier=<verifier>
   ```
   → `{ access_token, refresh_token, expires_in, token_type: "Bearer", scope }`.
4. Store both tokens. Send `Authorization: Bearer <access_token>` on API calls;
   refresh with `grant_type=refresh_token` before expiry (the response rotates
   the refresh token — persist the new one).

## MCP clients

MCP clients discover everything from the metadata documents. On a `401`, the RS
returns
`WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource", scope="…"`.
A client then identifies itself in one of two ways.

Well-known agents (Claude, Codex, Grok Build, VS Code, …) are matched against the
curated `known-apps.ts` registry to earn the verified badge + official logo;
self-asserted metadata never confers verification on its own.

### Client ID Metadata Documents

The `client_id` is the https URL of a JSON document describing the client
([draft](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)),
which the MCP specification recommends since 2026-07-28. Clients that support it
use it as soon as the AS metadata says `client_id_metadata_document_supported`.

- `client-metadata.ts` reads and validates the document. The URL is chosen by a
  stranger, so it only connects to public addresses, follows no redirect and
  reads at most 16 KB.
- `resolveConsentClient` reads it when a **signed-in** user opens the consent
  page, and stores it in `oauth_clients` until `metadataExpiresAt`: what
  `Cache-Control` says, between 5 minutes and a day. When the host is down, the
  page says so.
- Everything after uses the stored client: approving, so the user approves what
  the page showed, and `POST /oauth/token` and `/oauth/revoke`, which are open to
  anyone. Existing connections keep working when the host is down.
- Only public clients are supported (`none`, with PKCE). `private_key_jwt` is
  not.
- Only the owner of a host publishes documents on it, so the host of the
  `client_id` is what earns the verified badge. The consent page shows it, along
  with the host the authorization leads to.

### Dynamic Client Registration

Deprecated by the MCP specification, and kept for the clients that do not
publish a document.

Registration is anonymous. Hosted connectors (claude.ai, ChatGPT, Grok Build's
cloud agents) register one client per user from a few shared egress IPs, so its per-IP
budget is generous and spam is bounded elsewhere: metadata fields are capped,
and the `oauth-abandoned-clients` cron deletes clients nobody authorized within
a day.
