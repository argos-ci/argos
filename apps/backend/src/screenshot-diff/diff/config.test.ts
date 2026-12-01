import { describe, expect, it } from "vitest";

import {
  getDiffConfigOrigin,
  getDiffSettings,
  getDiffSettingsConfig,
  getIrisDiffOptions,
  getLegacyThresholdDiffConfig,
} from "./config";

describe("getDiffSettings", () => {
  it.each([
    [
      "the screenshot's settings over the project's",
      { diffConfig: "strict", threshold: null },
      { diffConfig: "relaxed" },
      { settings: { config: "strict" }, source: "screenshot" },
    ],
    [
      "a legacy threshold over the project's settings",
      { diffConfig: null, threshold: 0.2 },
      { diffConfig: "relaxed" },
      { settings: { threshold: 0.2 }, source: "screenshot" },
    ],
    [
      "the project's settings",
      { diffConfig: null, threshold: null },
      { diffConfig: "relaxed" },
      { settings: { config: "relaxed" }, source: "project" },
    ],
    [
      "the default",
      { diffConfig: null, threshold: null },
      { diffConfig: null },
      { settings: { config: "standard" }, source: "project" },
    ],
  ] as const)("takes %s", (_, screenshot, project, expected) => {
    expect(getDiffSettings({ screenshot, project })).toEqual(expected);
  });
});

describe("getLegacyThresholdDiffConfig", () => {
  it("is the standard preset at 0.5", () => {
    expect(getLegacyThresholdDiffConfig(0.5)).toBe("standard");
  });

  it.each([
    [
      0.05,
      [
        { colorThreshold: 0.015, minDiffArea: "min(2px, 0.002%)" },
        { colorThreshold: 0.00225, minDiffArea: "0.3%" },
      ],
    ],
    [
      0,
      [
        { colorThreshold: 0, minDiffArea: "min(0px, 0%)" },
        { colorThreshold: 0, minDiffArea: "0%" },
      ],
    ],
  ])("writes %s as the tiers it scales", (threshold, detectors) => {
    expect(getLegacyThresholdDiffConfig(threshold)).toEqual({
      antialiasing: "classic",
      detectors,
    });
  });
});

describe("getDiffSettingsConfig", () => {
  it("leaves out the default", () => {
    expect(getDiffSettingsConfig({ config: "standard" })).toBeNull();
    expect(getDiffSettingsConfig({ threshold: 0.5 })).toBeNull();
  });

  it("keeps anything else", () => {
    expect(getDiffSettingsConfig({ config: "tolerant" })).toBe("tolerant");
  });
});

describe("getDiffConfigOrigin", () => {
  const none = { diffConfig: null, threshold: null };

  it.each([
    [
      "the project's settings the diff was computed with",
      { stored: "tolerant", screenshot: none },
      { config: "tolerant", source: "project" },
    ],
    [
      "a screenshot's settings, even on a diff never computed",
      { stored: null, screenshot: { diffConfig: "strict", threshold: null } },
      { config: "strict", source: "screenshot" },
    ],
    [
      "nothing for the default",
      { stored: null, screenshot: { diffConfig: null, threshold: 0.5 } },
      null,
    ],
  ] as const)("shows %s", (_, args, expected) => {
    expect(getDiffConfigOrigin(args)).toEqual(expected);
  });
});

describe("getIrisDiffOptions", () => {
  it("passes a legacy threshold as it is", () => {
    expect(getIrisDiffOptions({ threshold: 0.2 })).toEqual({ threshold: 0.2 });
  });

  it("turns detectors into tiers", () => {
    expect(
      getIrisDiffOptions({
        config: {
          detectors: [
            { colorThreshold: 0.1, minDiffArea: "5px" },
            { colorThreshold: 0.05, minDiffArea: "1%" },
            { colorThreshold: 0.2, minDiffArea: "min(20px, 0.02%)" },
          ],
          antialiasing: "off",
        },
      }),
    ).toEqual({
      tiers: [
        { threshold: 0.1, minScore: 1, maxIgnoredPixels: 5 },
        { threshold: 0.05, minScore: 0.01 },
        { threshold: 0.2, minScore: 0.0002, maxIgnoredPixels: 20 },
      ],
      antialiasing: false,
    });
  });
});
