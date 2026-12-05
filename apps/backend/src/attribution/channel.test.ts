import { describe, expect, it } from "vitest";

import {
  getAcquisitionChannel,
  getAcquisitionDetail,
  type AcquisitionChannel,
} from "./channel";
import type { AttributionTouch } from "./touch";

const at = "2026-12-05T10:00:00.000Z";

describe("getAcquisitionChannel", () => {
  it.each<[Omit<AttributionTouch, "at"> | null, AcquisitionChannel]>([
    [null, "direct"],
    [{ landingPath: "/" }, "direct"],

    // Ad click identifiers win over everything else.
    [{ clickIds: { gclid: "x" } }, "google_ads"],
    [{ clickIds: { gbraid: "x" } }, "google_ads"],
    [{ clickIds: { wbraid: "x" } }, "google_ads"],
    [{ clickIds: { oppref: "x" }, source: "chatgpt.com" }, "chatgpt_ads"],
    [{ clickIds: { msclkid: "x" } }, "microsoft_ads"],
    [{ clickIds: { li_fat_id: "x" } }, "linkedin_ads"],
    [{ clickIds: { rdt_cid: "x" } }, "other_ads"],

    // A paid medium names the network through its source.
    [{ source: "chatgpt", medium: "cpc" }, "chatgpt_ads"],
    [{ source: "Google", medium: "CPC" }, "google_ads"],
    [{ source: "bing", medium: "ppc" }, "microsoft_ads"],
    [{ source: "linkedin", medium: "paid_social" }, "linkedin_ads"],
    [{ source: "reddit", medium: "paid" }, "other_ads"],

    // ChatGPT tags the links it cites, outside its ads.
    [{ source: "chatgpt.com" }, "ai_assistant"],
    [{ referrer: "chatgpt.com" }, "ai_assistant"],
    [{ referrer: "www.perplexity.ai" }, "ai_assistant"],
    [{ referrer: "claude.ai" }, "ai_assistant"],
    [{ referrer: "gemini.google.com" }, "ai_assistant"],

    [{ source: "newsletter", medium: "email" }, "email"],

    [{ referrer: "t.co" }, "social"],
    [{ referrer: "www.linkedin.com" }, "social"],
    [{ referrer: "news.ycombinator.com" }, "social"],
    [{ source: "twitter" }, "social"],
    [{ source: "launch", medium: "social" }, "social"],
    [{ clickIds: { fbclid: "x" } }, "social"],

    [{ referrer: "www.google.com" }, "search"],
    [{ referrer: "www.google.co.uk" }, "search"],
    [{ referrer: "duckduckgo.com" }, "search"],
    [{ source: "google", medium: "organic" }, "search"],

    [{ referrer: "github.com" }, "github"],
    [{ source: "github" }, "github"],

    [{ source: "partner", campaign: "launch" }, "other"],
    [{ referrer: "dev.to" }, "referral"],
    [{ referrer: "argos-ci.github.io" }, "referral"],
  ])("classifies %j as %s", (touch, channel) => {
    expect(getAcquisitionChannel(touch && { at, ...touch })).toBe(channel);
  });
});

describe("getAcquisitionDetail", () => {
  it.each<[Omit<AttributionTouch, "at">, string | null]>([
    [{ source: "chatgpt", campaign: "cmpn_1" }, "chatgpt / cmpn_1"],
    [{ source: "chatgpt" }, "chatgpt"],
    [{ referrer: "dev.to" }, "dev.to"],
    [{ referrer: "dev.to", campaign: "launch" }, "dev.to / launch"],
    [{ clickIds: { gclid: "x" } }, null],
  ])("labels %j as %s", (touch, detail) => {
    expect(getAcquisitionDetail({ at, ...touch })).toBe(detail);
  });
});
