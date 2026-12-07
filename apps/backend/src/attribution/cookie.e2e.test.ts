import { invariant } from "@argos/util/invariant";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { generateAuthEmailCode } from "@/auth/email";
import { UserEmail, UserSignupAttribution } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { apolloServer, createApolloMiddleware } from "@/graphql/apollo";
import { expectNoGraphQLError } from "@/graphql/testing";
import { createApolloServerApp } from "@/graphql/tests/util";

import { captureAttribution } from "./cookie";
import {
  ATTRIBUTION_COOKIE_NAME,
  type Attribution,
  type AttributionTouch,
} from "./touch";

const first: AttributionTouch = {
  at: "2026-11-20T09:00:00.000Z",
  source: "chatgpt",
  medium: "cpc",
  campaign: "cmpn_6aa2",
  clickIds: { oppref: "preview_mock" },
  landingPath: "/",
};

const last: AttributionTouch = {
  at: "2026-12-01T09:00:00.000Z",
  referrer: "www.google.com",
  landingPath: "/pricing",
};

function getAttributionCookie(attribution: Attribution) {
  return `${ATTRIBUTION_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(attribution))}`;
}

async function signUpWithEmail(email: string, cookie?: string) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    null,
  );
  const code = await generateAuthEmailCode(email);
  const req = request(app).post("/graphql");
  if (cookie) {
    req.set("Cookie", cookie);
  }
  const res = await req.send({
    query: `
      mutation AuthenticateWithEmail($input: AuthFromEmailInput!) {
        authenticateWithEmail(input: $input) {
          creation
        }
      }
    `,
    variables: { input: { email, code } },
  });
  expectNoGraphQLError(res);
  return res;
}

async function getAttributionByEmail(email: string) {
  const userEmail = await UserEmail.query().findById(email).throwIfNotFound();
  return UserSignupAttribution.query().findOne({ userId: userEmail.userId });
}

describe("signup attribution", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("records the touches of the cookie when an account is created", async () => {
    const res = await signUpWithEmail(
      "new@example.com",
      getAttributionCookie({ v: 1, first, last }),
    );

    expect(res.body.data.authenticateWithEmail.creation).toBe(true);
    await expect(
      getAttributionByEmail("new@example.com"),
    ).resolves.toMatchObject({ firstTouch: first, lastTouch: last });
    expect(res.headers["set-cookie"]).toContainEqual(
      expect.stringMatching(/^argos_attribution=;/),
    );
  });

  it("records a direct signup when there is no cookie", async () => {
    await signUpWithEmail("direct@example.com");

    await expect(
      getAttributionByEmail("direct@example.com"),
    ).resolves.toMatchObject({ firstTouch: null, lastTouch: null });
  });

  it("records a direct signup when the cookie cannot be read", async () => {
    await signUpWithEmail("garbled@example.com", "argos_attribution=%E0%A4%A");

    await expect(
      getAttributionByEmail("garbled@example.com"),
    ).resolves.toMatchObject({ firstTouch: null, lastTouch: null });
  });

  it("records a direct signup when the cookie holds a control character", async () => {
    await signUpWithEmail(
      "nul@example.com",
      getAttributionCookie({
        v: 1,
        first: { ...first, source: "chat\u0000gpt" },
        last,
      }),
    );

    await expect(
      getAttributionByEmail("nul@example.com"),
    ).resolves.toMatchObject({ firstTouch: null, lastTouch: null });
  });

  it("records nothing when an existing user logs in", async () => {
    const userAccount = await factory.UserAccount.create();
    invariant(userAccount.userId, "A user account has no user");
    await factory.UserEmail.create({
      userId: userAccount.userId,
      email: "existing@example.com",
      verified: true,
    });

    const res = await signUpWithEmail(
      "existing@example.com",
      getAttributionCookie({ v: 1, first, last }),
    );

    expect(res.body.data.authenticateWithEmail.creation).toBe(false);
    await expect(
      getAttributionByEmail("existing@example.com"),
    ).resolves.toBeUndefined();
  });
});

describe("captureAttribution", () => {
  const app = express();
  app.get("/{*splat}", (req, res) => {
    captureAttribution(req, res);
    res.sendStatus(200);
  });

  function findSetCookie(res: request.Response): string | undefined {
    const setCookie: unknown = res.headers["set-cookie"];
    return [setCookie]
      .flat()
      .find(
        (value): value is string =>
          typeof value === "string" && value.startsWith("argos_attribution="),
      );
  }

  function readSetCookie(res: request.Response): Attribution | null {
    const cookie = findSetCookie(res);
    if (!cookie) {
      return null;
    }
    const value = cookie.slice("argos_attribution=".length).split(";")[0];
    return value ? JSON.parse(decodeURIComponent(value)) : null;
  }

  it("records the campaign a visitor lands on the app from", async () => {
    const res = await request(app).get(
      "/signup?utm_source=google&utm_medium=cpc&gclid=abc",
    );

    expect(readSetCookie(res)).toMatchObject({
      v: 1,
      first: {
        source: "google",
        medium: "cpc",
        clickIds: { gclid: "abc" },
        landingPath: "/signup",
      },
    });
    expect(findSetCookie(res)).toMatch(/HttpOnly/);
  });

  it("keeps the first touch of an existing cookie", async () => {
    const res = await request(app)
      .get("/signup")
      .set("Cookie", getAttributionCookie({ v: 1, first, last: first }))
      .set("Referer", "https://github.com/argos-ci/argos");

    expect(readSetCookie(res)).toMatchObject({
      first,
      last: { referrer: "github.com", landingPath: "/signup" },
    });
  });

  it("records only the section of the page landed on", async () => {
    const res = await request(app)
      .get("/teams/invite/secret-invite-token")
      .set("Referer", "https://app.slack.com/");

    expect(readSetCookie(res)).toMatchObject({
      first: { referrer: "app.slack.com", landingPath: "/teams" },
    });
    expect(findSetCookie(res)).not.toContain("secret-invite-token");
  });

  it("leaves a signed-in visitor alone", async () => {
    const res = await request(app)
      .get("/?utm_source=google&utm_medium=cpc")
      .set("Cookie", "argos_logged_in=1");

    expect(readSetCookie(res)).toBeNull();
  });

  it("ignores the OAuth provider redirecting back", async () => {
    const res = await request(app)
      .get("/auth/github/callback?code=abc&state=def")
      .set("Referer", "https://github.com/");

    expect(readSetCookie(res)).toBeNull();
  });
});
