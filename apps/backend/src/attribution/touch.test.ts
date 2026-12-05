import { describe, expect, it } from "vitest";

import {
  mergeAttribution,
  parseAttribution,
  readTouch,
  serializeAttribution,
  type AttributionTouch,
} from "./touch";

const now = new Date("2026-12-05T10:00:00.000Z");
const at = now.toISOString();
const internalDomains = ["app.argos-ci.com", "argos-ci.com"];

function read(url: string, referrer: string | null = null) {
  const { searchParams, pathname } = new URL(url);
  return readTouch({
    searchParams,
    referrer,
    landingPath: pathname,
    now,
    internalDomains,
  });
}

describe("readTouch", () => {
  it.each<[string, string, string | null, AttributionTouch | null]>([
    [
      "reads UTM parameters and a click identifier",
      "https://argos-ci.com/?utm_source=chatgpt&utm_medium=cpc&utm_campaign=cmpn_6aa2&oppref=preview_mock",
      null,
      {
        at,
        source: "chatgpt",
        medium: "cpc",
        campaign: "cmpn_6aa2",
        clickIds: { oppref: "preview_mock" },
        landingPath: "/",
      },
    ],
    [
      "keeps the referring host only",
      "https://argos-ci.com/pricing",
      "https://www.google.fr/search?q=visual+testing",
      { at, referrer: "www.google.fr", landingPath: "/pricing" },
    ],
    [
      "ignores a referral from Argos itself",
      "https://argos-ci.com/pricing",
      "https://argos-ci.com/",
      null,
    ],
    [
      "ignores a referral from an Argos subdomain",
      "https://app.argos-ci.com/signup",
      "https://docs.argos-ci.com/",
      null,
    ],
    ["ignores a direct visit", "https://argos-ci.com/", null, null],
    [
      "ignores empty parameters and unknown ones",
      "https://argos-ci.com/?utm_source=&ref=producthunt",
      null,
      null,
    ],
    [
      "ignores an unreadable referrer",
      "https://argos-ci.com/",
      "not a url",
      null,
    ],
    [
      "strips control characters, which Postgres refuses in jsonb",
      "https://argos-ci.com/?utm_source=%00chat%01gpt&gclid=%00",
      null,
      { at, source: "chatgpt", landingPath: "/" },
    ],
    [
      "truncates oversized values",
      `https://argos-ci.com/?utm_campaign=${"a".repeat(200)}`,
      null,
      { at, campaign: "a".repeat(150), landingPath: "/" },
    ],
  ])("%s", (_name, url, referrer, expected) => {
    expect(read(url, referrer)).toEqual(expected);
  });
});

describe("parseAttribution", () => {
  const touch: AttributionTouch = { at, source: "newsletter" };

  it("drops fields it does not know", () => {
    expect(
      parseAttribution(
        JSON.stringify({ v: 1, first: touch, last: { ...touch, extra: 1 } }),
      ),
    ).toEqual({ v: 1, first: touch, last: touch });
  });

  it.each([
    ["no cookie", null],
    ["malformed JSON", "{"],
    ["another version", JSON.stringify({ v: 2, first: touch, last: touch })],
    [
      "an invalid date",
      JSON.stringify({ v: 1, first: { at: "yesterday" }, last: touch }),
    ],
    [
      "a control character",
      JSON.stringify({
        v: 1,
        first: { at, source: "chat\u0000gpt" },
        last: touch,
      }),
    ],
    [
      "an unknown click identifier",
      JSON.stringify({
        v: 1,
        first: { at, clickIds: { foo: "bar" } },
        last: touch,
      }),
    ],
  ])("reads %s as no attribution", (_name, value) => {
    expect(parseAttribution(value)).toBeNull();
  });
});

describe("serializeAttribution", () => {
  it("refuses a value that would not fit in a cookie", () => {
    const touch: AttributionTouch = {
      at,
      source: "é".repeat(150),
      campaign: "é".repeat(150),
      content: "é".repeat(150),
    };
    expect(serializeAttribution(mergeAttribution(null, touch))).toBeNull();
  });
});
