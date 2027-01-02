/**
 * OAuth 2.1 scope catalog.
 *
 * Scopes are enforced *on top of* the user's real account/project role, which is
 * re-validated on every request (see `auth/oauth-access-token.ts`). A scope can
 * therefore only ever *narrow* what the authenticated user is already allowed to
 * do — never widen it.
 */

/**
 * How much a scope lets an application do. The consent screen offers one
 * preset per level, each granting every requested scope up to that level.
 */
export type OAuthScopeLevel = "read" | "write" | "admin";

export const OAUTH_SCOPES = {
  profile: {
    title: "Profile",
    description: "Read your Argos profile and the list of teams you belong to.",
    level: "read",
  },
  "projects:read": {
    title: "Read projects",
    description: "Read your projects, builds, snapshots, diffs, and analytics.",
    level: "read",
  },
  "projects:write": {
    title: "Manage projects",
    description: "Create and configure projects and their settings.",
    // Every endpoint behind it — creating, configuring and transferring a
    // project, managing its contributors — requires administrator access.
    level: "admin",
  },
  "deployments:read": {
    title: "Read deployments",
    description: "Read your private deployments, such as their Storybook docs.",
    level: "read",
  },
  "builds:write": {
    title: "Upload builds",
    description: "Create and upload builds and screenshots.",
    level: "write",
  },
  "reviews:write": {
    title: "Review builds",
    description:
      "Approve, reject, or dismiss build reviews and ignore changes.",
    level: "write",
  },
  "comments:read": {
    title: "Read comments",
    description: "Read build comments and threads.",
    level: "read",
  },
  "comments:write": {
    title: "Write comments",
    description:
      "Post, edit, and delete comments and explanations of changes, add reactions, and manage subscriptions.",
    level: "write",
  },
  "media:read": {
    title: "Read media",
    description: "Read the images and videos uploaded to your teams.",
    level: "read",
  },
  "media:write": {
    title: "Upload media",
    description:
      "Upload images and videos, and delete the ones already uploaded.",
    level: "write",
  },
  "account:admin": {
    title: "Administer organizations",
    description: "Manage organization settings and members.",
    level: "admin",
  },
} as const satisfies Record<
  string,
  { title: string; description: string; level: OAuthScopeLevel }
>;

export type OAuthScope = keyof typeof OAUTH_SCOPES;

/** All supported scopes, in the order they should be presented to the user. */
export const OAUTH_SCOPE_LIST = Object.keys(OAUTH_SCOPES) as OAuthScope[];

/**
 * The scope of the Storybook MCP of deployments (`src/storybook-mcp/`), the
 * only one they advertise.
 */
export const DEPLOYMENTS_READ_SCOPE = "deployments:read" satisfies OAuthScope;

/**
 * The scopes the REST API and the Argos MCP advertise. MCP clients request
 * every advertised scope, and neither serves anything behind
 * {@link DEPLOYMENTS_READ_SCOPE}.
 */
export const API_SCOPE_LIST = OAUTH_SCOPE_LIST.filter(
  (scope) => scope !== DEPLOYMENTS_READ_SCOPE,
);

export function isOAuthScope(value: string): value is OAuthScope {
  return Object.prototype.hasOwnProperty.call(OAUTH_SCOPES, value);
}

/**
 * Parse a space-delimited scope string into a de-duplicated list of known
 * scopes. Unknown/empty entries are dropped.
 */
export function parseScopeString(
  scope: string | null | undefined,
): OAuthScope[] {
  if (!scope) {
    return [];
  }
  const seen = new Set<OAuthScope>();
  for (const entry of scope.split(/\s+/)) {
    if (isOAuthScope(entry)) {
      seen.add(entry);
    }
  }
  return OAUTH_SCOPE_LIST.filter((scope) => seen.has(scope));
}

/**
 * The scopes an authorization request asks for. `scope` is optional, and a
 * request without it gets a default rather than nothing (RFC 6749 §3.3):
 * ChatGPT omits it when it connects a plugin. The user still picks what to
 * grant on the consent screen.
 */
export function getRequestedScopes(scope: string): OAuthScope[] {
  return scope.trim() ? parseScopeString(scope) : API_SCOPE_LIST;
}

/**
 * Parse a scope string, throwing on any unknown scope. Used where the OAuth
 * spec expects an `invalid_scope` error rather than silent truncation.
 */
export function parseScopeStringStrict(
  scope: string | null | undefined,
): OAuthScope[] {
  if (!scope) {
    return [];
  }
  const entries = scope.split(/\s+/).filter(Boolean);
  const unknown = entries.filter((entry) => !isOAuthScope(entry));
  if (unknown.length > 0) {
    throw new UnknownScopeError(unknown);
  }
  return parseScopeString(scope);
}

export function serializeScopes(scopes: readonly OAuthScope[]): string {
  return scopes.join(" ");
}

export class UnknownScopeError extends Error {
  scopes: string[];
  constructor(scopes: string[]) {
    super(`Unknown scope(s): ${scopes.join(", ")}`);
    this.name = "UnknownScopeError";
    this.scopes = scopes;
  }
}
