import type { JSONSchema } from "objection";
import { z } from "zod";

/**
 * Where a visitor came from: the campaign or site that brought them, as read
 * off the URL they landed on and its referrer.
 *
 * The `argos_attribution` cookie holds two of them, and is written by both the
 * marketing site (argos-ci/argos-ci.com, `proxy.ts`) and the app shell, which
 * live in separate repositories. A change to its shape goes in both, and `v`
 * is bumped when an older value can no longer be read.
 */
export const ATTRIBUTION_COOKIE_NAME = "argos_attribution";

export const ATTRIBUTION_COOKIE_MAX_AGE_MS = 90 * 24 * 3600 * 1000;

const UTM_PARAMS = {
  utm_source: "source",
  utm_medium: "medium",
  utm_campaign: "campaign",
  utm_term: "term",
  utm_content: "content",
} as const;

/** The click identifiers ad networks append, which their conversion APIs match on. */
const CLICK_ID_PARAMS = [
  "gclid",
  "gbraid",
  "wbraid",
  "oppref",
  "msclkid",
  "li_fat_id",
  "fbclid",
  "twclid",
  "rdt_cid",
] as const;

export type ClickIdParam = (typeof CLICK_ID_PARAMS)[number];

const MAX_PARAM_LENGTH = 150;
const MAX_CLICK_ID_LENGTH = 255;
const MAX_HOST_LENGTH = 253;

/**
 * Browsers drop a cookie over 4096 bytes, name and attributes included, so a
 * value that would not fit is not written at all.
 */
const MAX_COOKIE_VALUE_LENGTH = 3800;

/**
 * Postgres refuses `\u0000` in a jsonb value, so a link carrying one would fail
 * the signup that stores it. Stripped when read off a URL, refused in a cookie.
 */
const CONTROL_CHARACTERS = /\p{Cc}/gu;

const TextSchema = z
  .string()
  .min(1)
  .regex(/^\P{Cc}*$/u);

const ParamSchema = TextSchema.max(MAX_PARAM_LENGTH);

const AttributionTouchSchema = z.object({
  at: z.iso.datetime(),
  source: ParamSchema.optional(),
  medium: ParamSchema.optional(),
  campaign: ParamSchema.optional(),
  term: ParamSchema.optional(),
  content: ParamSchema.optional(),
  clickIds: z
    .partialRecord(z.enum(CLICK_ID_PARAMS), TextSchema.max(MAX_CLICK_ID_LENGTH))
    .optional(),
  /** The referring site's hostname, only when it is not Argos itself. */
  referrer: TextSchema.max(MAX_HOST_LENGTH).optional(),
  /** The page landed on. On the app, only its first segment. */
  landingPath: ParamSchema.optional(),
});

export type AttributionTouch = z.infer<typeof AttributionTouchSchema>;

/** A stored touch column. */
export const attributionTouchJsonSchema = z.toJSONSchema(
  AttributionTouchSchema.nullable(),
  { io: "input" },
) as JSONSchema;

const AttributionSchema = z.object({
  v: z.literal(1),
  first: AttributionTouchSchema,
  last: AttributionTouchSchema,
});

export type Attribution = z.infer<typeof AttributionSchema>;

/** Whether `host` is one of `domains` or a subdomain of one. */
export function matchesDomain(host: string, domains: string[]) {
  return domains.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function readParam(params: URLSearchParams, name: string, maxLength: number) {
  const value = params.get(name)?.replace(CONTROL_CHARACTERS, "").trim();
  return value ? value.slice(0, maxLength) : undefined;
}

function readExternalReferrer(
  referrer: string | null,
  internalDomains: string[],
): string | undefined {
  if (!referrer) {
    return undefined;
  }
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (!host || matchesDomain(host, internalDomains)) {
    return undefined;
  }
  return host.slice(0, MAX_HOST_LENGTH);
}

/**
 * The touch a page view records, or null when it carries no campaign and
 * comes from no other site: browsing between Argos pages, or a direct visit,
 * which must not replace the campaign that brought the visitor.
 */
export function readTouch(input: {
  searchParams: URLSearchParams;
  referrer: string | null;
  /** What to record of the page landed on, which must hold no secret. */
  landingPath: string;
  now: Date;
  /** Hostnames whose subdomains are Argos too, so never a referral. */
  internalDomains: string[];
}): AttributionTouch | null {
  const { searchParams } = input;
  const touch: AttributionTouch = { at: input.now.toISOString() };
  let found = false;

  for (const [param, key] of Object.entries(UTM_PARAMS)) {
    const value = readParam(searchParams, param, MAX_PARAM_LENGTH);
    if (value) {
      touch[key] = value;
      found = true;
    }
  }

  for (const param of CLICK_ID_PARAMS) {
    const value = readParam(searchParams, param, MAX_CLICK_ID_LENGTH);
    if (value) {
      touch.clickIds = { ...touch.clickIds, [param]: value };
      found = true;
    }
  }

  const referrer = readExternalReferrer(input.referrer, input.internalDomains);
  if (referrer) {
    touch.referrer = referrer;
    found = true;
  }

  if (!found) {
    return null;
  }

  touch.landingPath = input.landingPath.slice(0, MAX_PARAM_LENGTH);
  return touch;
}

/**
 * The first touch stays the one that first brought the visitor; the last is
 * always the newest.
 */
export function mergeAttribution(
  existing: Attribution | null,
  touch: AttributionTouch,
): Attribution {
  return { v: 1, first: existing?.first ?? touch, last: touch };
}

/**
 * The cookie value, already decoded. Anything unreadable counts as no cookie:
 * it was written by a version that no longer matches, or by someone else.
 */
export function parseAttribution(value: string | null): Attribution | null {
  if (!value) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return null;
  }
  const result = AttributionSchema.safeParse(json);
  return result.success ? result.data : null;
}

/** The cookie value to write, or null when it would not fit in a cookie. */
export function serializeAttribution(attribution: Attribution): string | null {
  const value = JSON.stringify(attribution);
  return encodeURIComponent(value).length > MAX_COOKIE_VALUE_LENGTH
    ? null
    : value;
}
