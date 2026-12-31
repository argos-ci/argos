//
// Client ID Metadata Documents
// (https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/):
// a client whose `client_id` is the https URL of a JSON document describing it,
// which Argos reads instead of having the client register.
//
import { normalizeContentType } from "@argos/schemas/content-type";
import { isAllowedRedirectUri } from "@argos/util/url";
import { clamp } from "lodash-es";
import { fetch, type Dispatcher, type Response } from "undici";
import { z } from "zod";

import { boom } from "@/util/error";
import { checkIsPublicHostname, publicAgent } from "@/util/public-network";

const FETCH_TIMEOUT_MS = 5_000;

/**
 * The draft recommends 5 KB. A document publishing its keys inline can need
 * more.
 */
const MAX_DOCUMENT_BYTES = 16 * 1024;

/** Every metadata column of `oauth_clients` is a `varchar(255)`. */
const MAX_COLUMN_LENGTH = 255;

/** How long a document is reused, whatever its cache headers say. */
const MIN_CACHE_SECONDS = 5 * 60;
const MAX_CACHE_SECONDS = 24 * 60 * 60;

/**
 * Whether a client is identified by a metadata document. The ids Argos
 * generates or seeds never start with `https://`.
 */
export function checkIsMetadataClientId(clientId: string): boolean {
  return clientId.startsWith("https://");
}

/**
 * Whether Argos can read the document a `client_id` points to. The URL has to
 * be written in its normalized form: the draft compares identifiers as strings,
 * so the URL fetched and the one compared must not differ.
 */
export function checkIsReadableClientId(clientId: string): boolean {
  const url = URL.parse(clientId);
  return (
    url !== null &&
    url.href === clientId &&
    url.protocol === "https:" &&
    url.pathname !== "/" &&
    !url.username &&
    !url.password &&
    !clientId.includes("#") &&
    clientId.length <= MAX_COLUMN_LENGTH &&
    checkIsPublicHostname(url.hostname)
  );
}

const ClientMetadataSchema = z
  .object({
    client_id: z.string(),
    client_name: z.string().trim().min(1).max(MAX_COLUMN_LENGTH),
    redirect_uris: z
      .array(
        z.string().refine(isAllowedRedirectUri, {
          error: "must use https, a loopback http address or a private scheme",
        }),
      )
      .min(1),
    // Only shown to the user: one that does not fit is left out.
    client_uri: z
      .url()
      .max(MAX_COLUMN_LENGTH)
      .optional()
      .catch(() => undefined),
    grant_types: z
      .array(z.string())
      .refine((types) => types.includes("authorization_code"), {
        error: "must include authorization_code",
      })
      .optional(),
    response_types: z
      .array(z.string())
      .refine((types) => types.includes("code"), { error: "must include code" })
      .optional(),
    token_endpoint_auth_method: z.string().default("none"),
    token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
    client_secret: z.never({ error: "must not be published" }).optional(),
  })
  // The list wins over the single method, which only states a preference:
  // ChatGPT prefers `private_key_jwt` and also lists `none`.
  .refine(
    (metadata) =>
      (
        metadata.token_endpoint_auth_methods_supported ?? [
          metadata.token_endpoint_auth_method,
        ]
      ).includes("none"),
    {
      path: ["token_endpoint_auth_methods_supported"],
      error: "must include none",
    },
  );

type ClientMetadata = {
  clientId: string;
  clientName: string;
  clientUri: string | null;
  redirectUris: string[];
  metadataExpiresAt: string;
};

/** The body of a response, or `null` when it is longer than the limit. */
async function readBody(response: Response): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_DOCUMENT_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** How long a response can be reused, within the bounds Argos sets. */
export function getCacheSeconds(cacheControl: string | null): number {
  const maxAge = cacheControl?.match(/(?:^|[\s,])max-age="?(\d+)/i)?.[1];
  const isStorable = !cacheControl?.match(/\bno-(?:store|cache)\b/i);
  const seconds = maxAge && isStorable ? Number(maxAge) : 0;
  return clamp(seconds, MIN_CACHE_SECONDS, MAX_CACHE_SECONDS);
}

/**
 * Read and validate the metadata document a `client_id` points to. Throws an
 * error to show to the user, who is in the middle of connecting the client.
 */
export async function fetchClientMetadata(
  clientId: string,
  dispatcher: Dispatcher = publicAgent,
): Promise<ClientMetadata> {
  if (!checkIsReadableClientId(clientId)) {
    throw boom(
      400,
      "The client ID of this application is not a URL Argos can read. Contact its developer.",
    );
  }

  const { host } = new URL(clientId);
  const invalid = (reason: string) =>
    boom(
      400,
      `The metadata ${host} publishes for this application is not valid: ${reason}. Contact its developer.`,
    );

  const unreachable = (error: unknown) =>
    boom(
      400,
      `Argos could not reach ${host} to identify this application. Try again in a few minutes.`,
      { cause: error },
    );

  const response = await fetch(clientId, {
    headers: { Accept: "application/json", "User-Agent": "Argos-OAuth" },
    // The document must be at the URL itself: a redirect would let any open
    // redirect of a trusted host vouch for a client.
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    dispatcher,
  }).catch((error: unknown) => {
    throw unreachable(error);
  });

  const contentType = normalizeContentType(
    response.headers.get("content-type") ?? "",
  );
  const refusal =
    response.status !== 200
      ? `expected HTTP 200, got ${response.status}`
      : !/^application\/(?:.+\+)?json$/.test(contentType)
        ? "it is not served as JSON"
        : null;
  if (refusal) {
    await response.body?.cancel().catch(() => undefined);
    throw invalid(refusal);
  }

  const body = await readBody(response).catch((error: unknown) => {
    throw unreachable(error);
  });
  if (body === null) {
    throw invalid(`it is over ${MAX_DOCUMENT_BYTES / 1024} KB`);
  }

  const parsed = ClientMetadataSchema.safeParse(parseJson(body));
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const path = issue?.path.join(".");
    throw invalid(path ? `${path} ${issue?.message}` : "it is not an object");
  }
  const metadata = parsed.data;
  if (metadata.client_id !== clientId) {
    throw invalid("client_id is not the URL it is published at");
  }

  const cacheSeconds = getCacheSeconds(response.headers.get("cache-control"));
  return {
    clientId,
    clientName: metadata.client_name,
    clientUri: metadata.client_uri ?? null,
    redirectUris: metadata.redirect_uris,
    metadataExpiresAt: new Date(Date.now() + cacheSeconds * 1000).toISOString(),
  };
}
