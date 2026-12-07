import { trimTrailingSlash } from "@argos/util/url";

import config from "@/config";
import { resolveDeploymentByDomain } from "@/deployment/resolve";
import { checkIsDeploymentsHostname } from "@/deployment/url";

import { API_SCOPE_LIST, OAUTH_SCOPE_LIST, type OAuthScope } from "./scopes";

/**
 * The OAuth issuer / Authorization Server base URL (the app origin, where login
 * and consent live).
 */
export function getOAuthIssuer(): string {
  return trimTrailingSlash(config.get("server.url"));
}

/** The API origin (Resource Server host), without the `/v2` prefix. */
function getApiOrigin(): string {
  return trimTrailingSlash(config.get("api.baseUrl"));
}

/** The canonical resource identifier (audience) for the REST API. */
export function getApiResourceUrl(): string {
  return `${getApiOrigin()}/v2`;
}

/** URL of the REST API's Protected Resource Metadata document. */
export function getProtectedResourceMetadataUrl(): string {
  return `${getApiOrigin()}/.well-known/oauth-protected-resource`;
}

/**
 * The canonical resource identifier (audience) for the MCP server, which lives
 * on its own subdomain (e.g. `https://mcp.argos-ci.com`).
 */
export function getMcpResourceUrl(): string {
  return trimTrailingSlash(config.get("mcp.baseUrl"));
}

/** URL of the MCP server's Protected Resource Metadata document. */
export function getMcpProtectedResourceMetadataUrl(): string {
  return `${getMcpResourceUrl()}/.well-known/oauth-protected-resource`;
}

/**
 * Whether the Argos MCP takes a token issued for a resource: its tool calls
 * run on the REST API, so tokens for either one.
 */
export function acceptsArgosMcpResource(resource: string): boolean {
  return resource === getMcpResourceUrl() || resource === getApiResourceUrl();
}

/**
 * Normalize an RFC 8707 resource identifier for comparison and storage.
 * Clients canonicalize URLs (e.g. `new URL(...)` appends a trailing slash to
 * an origin), so `https://mcp.argos-ci.com/` and `https://mcp.argos-ci.com`
 * must identify the same resource.
 */
export function normalizeResource(resource: string): string {
  return trimTrailingSlash(resource);
}

/**
 * The resource identifier (audience) of the Storybook MCP a deployment host
 * serves (`src/storybook-mcp/`).
 */
export function getStorybookMcpResourceUrl(host: string): string {
  return `https://${host}/mcp`;
}

/**
 * URL of the Protected Resource Metadata document of a Storybook MCP, at the
 * path RFC 9728 derives from its resource identifier.
 */
export function getStorybookMcpProtectedResourceMetadataUrl(
  host: string,
): string {
  return `https://${host}/.well-known/oauth-protected-resource/mcp`;
}

/**
 * The host a resource identifier names when it has the shape of a Storybook
 * MCP URL, `null` otherwise. The shape alone sets it apart from the REST API
 * and the Argos MCP; whether a deployment answers on the host is
 * {@link checkIsKnownResource}'s to check.
 */
export function parseStorybookMcpResource(resource: string): string | null {
  let url: URL;
  try {
    url = new URL(normalizeResource(resource));
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    // A bare alias resolves to a deployment too, but serves nothing.
    !url.hostname.includes(".") ||
    url.pathname !== "/mcp" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return null;
  }
  return url.hostname;
}

/**
 * Whether the Storybook MCP of `host` takes a token issued for a resource: its
 * own, or the Storybook MCP of any host under the deployments base domain,
 * where only Argos answers. The DNS of a custom domain belongs to its owner,
 * who could collect the tokens agents send there.
 */
export function acceptsStorybookMcpResource(
  resource: string,
  host: string,
): boolean {
  const resourceHost = parseStorybookMcpResource(resource);
  return (
    resourceHost !== null &&
    (resourceHost === host || checkIsDeploymentsHostname(resourceHost))
  );
}

/**
 * Whether the Authorization Server issues tokens for a resource identifier
 * (RFC 8707 audience): the REST API, the Argos MCP, or the Storybook MCP of a
 * host a deployment answers on.
 */
export async function checkIsKnownResource(resource: string): Promise<boolean> {
  if (
    [getApiResourceUrl(), getMcpResourceUrl()].includes(
      normalizeResource(resource),
    )
  ) {
    return true;
  }
  const host = parseStorybookMcpResource(resource);
  return host !== null && (await resolveDeploymentByDomain(host)) !== null;
}

/**
 * RFC 8414 Authorization Server Metadata.
 */
export function getAuthorizationServerMetadata() {
  const issuer = getOAuthIssuer();
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    introspection_endpoint: `${issuer}/oauth/introspect`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    scopes_supported: OAUTH_SCOPE_LIST,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    service_documentation: "https://argos-ci.com/docs/api-reference",
    // Auth.md (https://workos.com/auth-md) agent-registration discovery. The
    // `skill` document is the recipe agents actually follow — keep it in sync
    // with these endpoints (it lives in the argos-ci.com repo). Argos maps to
    // the profile's "anonymous" registration method: `register_uri` (RFC 7591
    // dynamic client registration) is open to anonymous agents, and the
    // registered client holds no credentials until a user claims it by
    // granting consent at `claim_uri` (authorization code + PKCE).
    agent_auth: {
      skill: "https://argos-ci.com/auth.md",
      register_uri: `${issuer}/oauth/register`,
      identity_types_supported: ["anonymous"],
      anonymous: {
        credential_types_supported: ["access_token", "refresh_token"],
      },
      claim_uri: `${issuer}/oauth/authorize`,
      revocation_uri: `${issuer}/oauth/revoke`,
    },
  };
}

/**
 * RFC 9728 Protected Resource Metadata. Defaults to the REST API resource;
 * the MCP servers pass their own resource identifier and scopes.
 */
export function getProtectedResourceMetadata(
  resource: string = getApiResourceUrl(),
  scopes: readonly OAuthScope[] = API_SCOPE_LIST,
) {
  return {
    resource,
    authorization_servers: [getOAuthIssuer()],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
  };
}
