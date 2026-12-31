import { isLoopbackHostname } from "@argos/util/url";
import type { Dispatcher } from "undici";

import { OAuthClient, OAuthGrant } from "@/database/models";
import {
  generateRandomString,
  hashToken,
  safeCompare,
} from "@/database/services/crypto";
import logger from "@/logger";

import {
  checkIsMetadataClientId,
  fetchClientMetadata,
} from "./client-metadata";
import { resolveKnownApp } from "./known-apps";

/**
 * Look up a client by its public `client_id`. One identified by a metadata
 * document is known once a user opened its consent page: only
 * `resolveConsentClient` reads the document.
 */
export async function getClientByClientId(
  clientId: string,
): Promise<OAuthClient | null> {
  return (await OAuthClient.query().findOne({ clientId })) ?? null;
}

/**
 * The client a user is asked to authorize. When its `client_id` is the URL of a
 * metadata document, the document is read, unless the stored copy is recent.
 *
 * Call it for a signed-in user only: it requests a URL the caller chose.
 */
export async function resolveConsentClient(
  clientId: string,
  dispatcher?: Dispatcher,
): Promise<OAuthClient | null> {
  const client = await getClientByClientId(clientId);
  if (!checkIsMetadataClientId(clientId)) {
    return client;
  }
  if (
    client?.metadataExpiresAt &&
    new Date(client.metadataExpiresAt) > new Date()
  ) {
    return client;
  }

  const metadata = await fetchClientMetadata(clientId, dispatcher);
  const values = { ...metadata, ...resolveClientVerification(metadata) };
  // Updated in place: the grants of its users hang off the row.
  return OAuthClient.query()
    .insert({
      ...values,
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "none",
      isFirstParty: false,
    })
    .onConflict("clientId")
    .merge([...Object.keys(values), "updatedAt"])
    .returning("*");
}

/**
 * Whether an actual `redirect_uri` matches a registered one.
 *
 * Registered URIs are matched exactly, except for loopback redirects
 * (RFC 8252 §7.3): a native client may vary the port at runtime, so for `http`
 * loopback hosts we compare everything *except* the port.
 */
export function redirectUriMatches(
  registered: string,
  actual: string,
): boolean {
  if (registered === actual) {
    return true;
  }
  let r: URL;
  let a: URL;
  try {
    r = new URL(registered);
    a = new URL(actual);
  } catch {
    return false;
  }
  const isLoopback =
    r.protocol === "http:" &&
    a.protocol === "http:" &&
    isLoopbackHostname(r.hostname) &&
    r.hostname === a.hostname;
  return (
    isLoopback &&
    r.pathname === a.pathname &&
    r.search === a.search &&
    r.hash === a.hash
  );
}

/**
 * Validate an actual `redirect_uri` against a client's registered URIs.
 */
export function validateRedirectUri(
  client: OAuthClient,
  redirectUri: string,
): boolean {
  return client.redirectUris.some((registered) =>
    redirectUriMatches(registered, redirectUri),
  );
}

/**
 * Verify a client secret against the stored hash. Returns `false` for public
 * clients (no secret) or when the secret is missing/incorrect.
 */
export function verifyClientSecret(
  client: OAuthClient,
  providedSecret: string | null,
): boolean {
  if (!client.clientSecretHash || !providedSecret) {
    return false;
  }
  return safeCompare(client.clientSecretHash, hashToken(providedSecret));
}

/**
 * Whether a client authenticates with a secret (confidential) vs relies on PKCE
 * only (public).
 */
export function isConfidentialClient(client: OAuthClient): boolean {
  return client.tokenEndpointAuthMethod !== "none";
}

/**
 * Generate a fresh client secret and its stored hash (confidential clients).
 */
function generateClientSecret(): { secret: string; hash: string } {
  const secret = generateRandomString(48);
  return { secret, hash: hashToken(secret) };
}

/**
 * Generate a public `client_id` for a dynamically-registered client.
 */
export function generateClientId(): string {
  return `oc_${generateRandomString(32)}`;
}

/**
 * Resolve verification state (verified badge + official logo) for a client from
 * its metadata, using the curated known-apps registry. Self-asserted metadata
 * (like `client_name`) never confers verification on its own.
 */
export function resolveClientVerification(metadata: {
  clientId?: string | null;
  softwareId?: string | null;
  clientUri?: string | null;
  redirectUris?: string[] | null;
}): { knownAppId: string | null; verified: boolean } {
  const app = resolveKnownApp(metadata);
  return { knownAppId: app?.id ?? null, verified: app !== null };
}

export type DynamicClientRegistration = {
  clientName: string;
  redirectUris: string[];
  clientUri?: string | null | undefined;
  logoUri?: string | null | undefined;
  softwareId?: string | null | undefined;
  grantTypes?: string[] | undefined;
  responseTypes?: string[] | undefined;
  scope?: string | null | undefined;
  tokenEndpointAuthMethod?:
    | "none"
    | "client_secret_basic"
    | "client_secret_post"
    | undefined;
};

/**
 * Create a dynamically-registered client (RFC 7591). Verification is derived
 * only from the curated known-apps registry — never from self-asserted values.
 */
export async function createDynamicClient(
  metadata: DynamicClientRegistration,
): Promise<{
  client: OAuthClient;
  clientSecret: string | null;
  registrationAccessToken: string;
}> {
  const clientId = generateClientId();
  const authMethod = metadata.tokenEndpointAuthMethod ?? "none";
  const secret = authMethod === "none" ? null : generateClientSecret();
  const registrationAccessToken = generateRandomString(40);
  const verification = resolveClientVerification({
    clientId,
    softwareId: metadata.softwareId ?? null,
    clientUri: metadata.clientUri ?? null,
    redirectUris: metadata.redirectUris,
  });

  const client = await OAuthClient.query().insertAndFetch({
    clientId,
    clientSecretHash: secret?.hash ?? null,
    clientName: metadata.clientName,
    clientUri: metadata.clientUri ?? null,
    logoUri: metadata.logoUri ?? null,
    redirectUris: metadata.redirectUris,
    grantTypes: metadata.grantTypes ?? ["authorization_code", "refresh_token"],
    responseTypes: metadata.responseTypes ?? ["code"],
    scope: metadata.scope ?? null,
    tokenEndpointAuthMethod: authMethod,
    softwareId: metadata.softwareId ?? null,
    isFirstParty: false,
    knownAppId: verification.knownAppId,
    verified: verification.verified,
    createdByUserId: null,
    registrationAccessTokenHash: hashToken(registrationAccessToken),
  });

  return {
    client,
    clientSecret: secret?.secret ?? null,
    registrationAccessToken,
  };
}

/** How long a registered client may wait for its first authorization. */
const ABANDONED_CLIENT_TTL = 24 * 60 * 60 * 1000;

/** Clients deleted per statement, so a pass never holds its locks for long. */
const PURGE_BATCH_SIZE = 1000;

/**
 * Delete the clients nobody authorized within a day of registering, or of the
 * last time their metadata document was read: a user can be approving it.
 *
 * Registration is anonymous and its rate limit is sized for hosted connectors,
 * so this is what bounds what a registration flood leaves behind. A day is
 * generous: MCP clients send the user to consent right after registering.
 *
 * Consent is what creates a grant, and revoking one only stamps `revokedAt`: a
 * client without grants is one nobody authorized, or whose every user has
 * since deleted their account.
 */
export async function purgeAbandonedClients(
  now: Date = new Date(),
): Promise<number> {
  const seenBefore = new Date(
    now.getTime() - ABANDONED_CLIENT_TTL,
  ).toISOString();
  let purged = 0;

  for (;;) {
    const count = await OAuthClient.query()
      .delete()
      .whereIn(
        "id",
        OAuthClient.query()
          .select("id")
          .where("isFirstParty", false)
          .whereNull("createdByUserId")
          .where("updatedAt", "<", seenBefore)
          .whereNotExists(
            OAuthGrant.query()
              .select(1)
              .whereColumn("oauth_grants.oauthClientId", "oauth_clients.id"),
          )
          .limit(PURGE_BATCH_SIZE),
      );

    if (count > 0) {
      purged += count;
      logger.info({ count }, "Purged abandoned OAuth clients");
    }
    if (count < PURGE_BATCH_SIZE) {
      return purged;
    }
  }
}
