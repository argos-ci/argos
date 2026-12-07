import type { Request, Response } from "express";
import { memoize } from "lodash-es";

import {
  getBaseCookieOptions,
  LOGGED_IN_COOKIE_NAME,
  readCookie,
} from "@/auth/session-cookie";
import config from "@/config";
import { UserSignupAttribution } from "@/database/models";

import {
  ATTRIBUTION_COOKIE_MAX_AGE_MS,
  ATTRIBUTION_COOKIE_NAME,
  mergeAttribution,
  parseAttribution,
  readTouch,
  serializeAttribution,
  type Attribution,
} from "./touch";

/** The sites that share the cookie: a link from them is no referral. */
const getInternalDomains = memoize((): string[] => {
  const domains = [new URL(config.get("server.url")).hostname];
  const sessionDomain = config.get("session.domain").replace(/^\./, "");
  if (sessionDomain) {
    domains.push(sessionDomain);
  }
  return domains;
});

/**
 * Where OAuth and SAML providers, and the MCP clients the app authorizes,
 * send the browser back: their Referer names the provider, not a referral.
 */
const PROTOCOL_PATHS = ["/auth/", "/oauth/"];

/**
 * The first segment of an app path: the rest can hold a secret, as the
 * `/teams/invite/:inviteSecret` join link does, and the cookie is sent to every
 * subdomain of the site.
 */
function getAppSection(path: string): string {
  return `/${path.split("/")[1] ?? ""}`;
}

function readAttributionCookie(req: Request): Attribution | null {
  return parseAttribution(readCookie(req, ATTRIBUTION_COOKIE_NAME));
}

/**
 * Record the campaign or site a signed-out visitor landed on the app from, for
 * ads and links that point at the app rather than the marketing site.
 */
export function captureAttribution(req: Request, res: Response): void {
  const referrer = req.get("referer") ?? null;
  if (
    (!referrer && !req.originalUrl.includes("?")) ||
    // Signed in, there is no signup left to attribute.
    readCookie(req, LOGGED_IN_COOKIE_NAME) ||
    PROTOCOL_PATHS.some((path) => req.path.startsWith(path))
  ) {
    return;
  }
  const touch = readTouch({
    searchParams: new URL(req.originalUrl, config.get("server.url"))
      .searchParams,
    referrer,
    landingPath: getAppSection(req.path),
    now: new Date(),
    internalDomains: getInternalDomains(),
  });
  if (!touch) {
    return;
  }
  const value = serializeAttribution(
    mergeAttribution(readAttributionCookie(req), touch),
  );
  if (!value) {
    return;
  }
  res.cookie(ATTRIBUTION_COOKIE_NAME, value, {
    ...getBaseCookieOptions(),
    httpOnly: true,
    maxAge: ATTRIBUTION_COOKIE_MAX_AGE_MS,
  });
}

/**
 * Store where a new user came from. Called once, when the account is created;
 * without a cookie, the row records a direct signup.
 */
export async function recordSignupAttribution(input: {
  req: Request;
  res: Response;
  userId: string;
}): Promise<void> {
  const { req, res, userId } = input;
  const attribution = readAttributionCookie(req);
  await UserSignupAttribution.query()
    .insert({
      userId,
      firstTouch: attribution?.first ?? null,
      lastTouch: attribution?.last ?? null,
    })
    .onConflict("userId")
    .ignore();
  if (attribution) {
    res.clearCookie(ATTRIBUTION_COOKIE_NAME, {
      ...getBaseCookieOptions(),
      httpOnly: true,
    });
  }
}
