import type { Request } from "express";

import { waitUntil } from "@/api/request-context";
import { OAuthAccessToken, OAuthGrant } from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { getClientKnownApp } from "@/oauth/known-apps";
import { getApiResourceUrl, normalizeResource } from "@/oauth/metadata";

import { boom } from "../util/error";
import type { AuthOAuthPayload } from "./payload";
import { resolveTokenScope } from "./token-scope";

/**
 * Whether the surface handling a request accepts tokens issued for a resource
 * identifier (RFC 8707 audience), passed normalized.
 */
export type AcceptsOAuthResource = (resource: string) => boolean;

/**
 * Request-scoped marker telling which resource identifiers the surface
 * handling the request accepts. Symbol-keyed so it can only be set by our own
 * middleware, never by external input. Absent on public REST API requests,
 * which keep the strict default audience.
 */
const kAcceptedOAuthResources = Symbol("acceptedOAuthResources");

export function markAcceptedOAuthResources(
  request: Request,
  accepts: AcceptsOAuthResource,
): void {
  (request as MarkedRequest)[kAcceptedOAuthResources] = accepts;
}

export function getAcceptedOAuthResources(
  request: Request,
): AcceptsOAuthResource | undefined {
  return (request as MarkedRequest)[kAcceptedOAuthResources];
}

/**
 * Request-scoped marker telling the token resolvers to skip `lastUsedAt`
 * bookkeeping. Set on the MCP loopback dispatch requests, whose outer request
 * has already recorded usage, so a single tool call doesn't write it twice.
 */
const kSkipUsageTracking = Symbol("skipUsageTracking");

export function markSkipUsageTracking(request: Request): void {
  (request as MarkedRequest)[kSkipUsageTracking] = true;
}

export function getSkipUsageTracking(request: Request): boolean {
  return (request as MarkedRequest)[kSkipUsageTracking] === true;
}

type MarkedRequest = Request & {
  [kAcceptedOAuthResources]?: AcceptsOAuthResource;
  [kSkipUsageTracking]?: boolean;
};

/**
 * Resolve an OAuth access token to an auth payload.
 *
 * Like personal access tokens, the token's account scope is re-validated
 * against the user's *current* team membership on every request, so losing
 * access to a team silently narrows (or invalidates) the token.
 */
export async function getAuthPayloadFromOAuthAccessToken(
  token: string,
  options?: {
    acceptsResource?: AcceptsOAuthResource | undefined;
    trackUsage?: boolean | undefined;
  },
): Promise<AuthOAuthPayload> {
  if (!OAuthAccessToken.isOAuthAccessToken(token)) {
    throw boom(400, "Invalid OAuth access token");
  }

  const accessToken = await OAuthAccessToken.query()
    .findOne({ tokenHash: hashToken(token) })
    .withGraphFetched(
      "grant.[user.[account,teams],grantAccounts.account,client]",
    );

  if (!accessToken) {
    throw boom(401, "Access token not found");
  }
  if (accessToken.revokedAt) {
    throw boom(401, "Access token has been revoked");
  }
  if (new Date(accessToken.expiresAt) <= new Date()) {
    throw boom(401, "Access token has expired");
  }
  // Audience binding (RFC 8707): a token issued for another resource must not
  // be accepted here. The REST API only accepts its own audience; the MCP
  // servers mark their requests with the audiences they accept. Tokens with no
  // bound resource are unscoped and accepted everywhere. Comparison is
  // normalized: clients canonicalize resource URLs (trailing slash).
  const acceptsResource =
    options?.acceptsResource ??
    ((resource: string) => resource === getApiResourceUrl());
  if (
    accessToken.resource &&
    !acceptsResource(normalizeResource(accessToken.resource))
  ) {
    throw boom(401, "Access token was not issued for this resource");
  }

  const { grant } = accessToken;
  if (grant.revokedAt) {
    throw boom(401, "Authorization has been revoked");
  }

  const { user, grantAccounts, client } = grant;

  const tokenScope = await resolveTokenScope(user, grantAccounts);

  if (
    tokenScope.scope.length === 0 &&
    tokenScope.restrictedScope.length === 0
  ) {
    throw boom(
      401,
      "This authorization has no valid scope, probably because you are no longer in the granted organization. Re-authorize the application.",
    );
  }

  // Bookkeeping — see the note in `getAuthPayloadFromUserAccessToken`. Skipped
  // when the caller already recorded usage (the MCP loopback re-auth).
  if (options?.trackUsage !== false) {
    const now = new Date().toISOString();
    await waitUntil(
      Promise.all([
        OAuthAccessToken.query()
          .patch({ lastUsedAt: now })
          .findById(accessToken.id),
        OAuthGrant.query().patch({ lastUsedAt: now }).findById(grant.id),
      ]),
    );
  }

  return {
    type: "oauth",
    account: user.account,
    user,
    ...tokenScope,
    oauthScopes: accessToken.scopes,
    clientId: client.clientId,
    knownAppId: getClientKnownApp(client)?.id ?? null,
    grantId: grant.id,
  };
}
