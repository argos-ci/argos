import { describe, expect, it } from "vitest";

import {
  checkIsAttachedAriaSnapshot,
  checkIsStorybookScreenshot,
  EMPTY_FILE_KEY,
} from "./argos-sdk";

function metadata(sdkName: string, automationLibraryName: string) {
  return {
    sdk: { name: sdkName, version: "1.0.0" },
    automationLibrary: { name: automationLibraryName, version: "1.0.0" },
  };
}

describe("checkIsStorybookScreenshot", () => {
  it("matches screenshots uploaded by the Storybook SDK", () => {
    expect(
      checkIsStorybookScreenshot(
        metadata("@argos-ci/storybook", "@storybook/test-runner"),
      ),
    ).toBe(true);
  });

  it("matches screenshots of stories uploaded by other SDKs", () => {
    expect(
      checkIsStorybookScreenshot(metadata("@argos-ci/vitest", "storybook")),
    ).toBe(true);
    expect(
      checkIsStorybookScreenshot(
        metadata("@argos-ci/vitest", "@storybook/addon-vitest"),
      ),
    ).toBe(true);
  });

  it("does not match other screenshots", () => {
    expect(
      checkIsStorybookScreenshot(metadata("@argos-ci/vitest", "vitest")),
    ).toBe(false);
    expect(
      checkIsStorybookScreenshot(
        metadata("@argos-ci/playwright", "@playwright/test"),
      ),
    ).toBe(false);
    expect(checkIsStorybookScreenshot(null)).toBe(false);
  });
});

describe("checkIsAttachedAriaSnapshot", () => {
  const bucket = new Set(["chromium/home.png", "chromium/home.aria.yml"]);
  const aria = {
    name: "chromium/home.aria.yml",
    parentName: "chromium/home.png",
    key: "a".repeat(64),
    isImage: false,
  };

  it.each([
    ["an ARIA snapshot attached to its screenshot", aria, true],
    ["a standalone ARIA snapshot", { ...aria, parentName: null }, false],
    [
      "an ARIA snapshot whose screenshot is not in the bucket",
      {
        ...aria,
        name: "chromium/about.aria.yml",
        parentName: "chromium/about.png",
      },
      false,
    ],
    [
      "a snapshot not named after its parent",
      { ...aria, name: "chromium/other.aria.yml" },
      false,
    ],
    [
      "a snapshot attached to an ARIA snapshot",
      {
        ...aria,
        name: "chromium/home.aria.aria.yml",
        parentName: "chromium/home.aria.yml",
      },
      false,
    ],
    ["an image named like an ARIA snapshot", { ...aria, isImage: true }, false],
    [
      "an empty ARIA snapshot whose file was recorded as an image",
      { ...aria, key: EMPTY_FILE_KEY, isImage: true },
      true,
    ],
  ])("%s", (_label, snapshot, expected) => {
    expect(checkIsAttachedAriaSnapshot(snapshot, bucket)).toBe(expected);
  });
});
