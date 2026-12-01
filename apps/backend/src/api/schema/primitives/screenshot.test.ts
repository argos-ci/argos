import { describe, expect, it } from "vitest";

import { ScreenshotInputSchema } from "./screenshot";

const base = { key: "a".repeat(64), name: "home.png" };

describe("ScreenshotInputSchema", () => {
  it("defaults contentType to image/png", () => {
    expect(ScreenshotInputSchema.parse(base).contentType).toBe("image/png");
  });

  it("accepts supported image and text content types", () => {
    const supported = [
      "image/png",
      "image/jpeg",
      "image/webp",
      "text/plain",
      "application/json",
      "application/yaml",
      "text/yaml",
      "application/xml",
      "text/xml",
      "text/html",
      "text/markdown",
    ];
    for (const contentType of supported) {
      expect(
        ScreenshotInputSchema.parse({ ...base, contentType }).contentType,
      ).toBe(contentType);
    }
  });

  it("normalizes the content type (lowercase and strips parameters)", () => {
    expect(
      ScreenshotInputSchema.parse({
        ...base,
        contentType: "TEXT/HTML; charset=utf-8",
      }).contentType,
    ).toBe("text/html");
  });

  it("accepts baseName as a single name or as a list of candidates", () => {
    expect(
      ScreenshotInputSchema.parse({ ...base, baseName: "home.png" }).baseName,
    ).toBe("home.png");
    expect(
      ScreenshotInputSchema.parse({
        ...base,
        baseName: ["home-variant-b.png", "home.png"],
      }).baseName,
    ).toEqual(["home-variant-b.png", "home.png"]);
  });

  it("rejects an empty list of baseName candidates", () => {
    expect(() =>
      ScreenshotInputSchema.parse({ ...base, baseName: [] }),
    ).toThrow();
  });

  it("rejects unsupported and unsafe content types", () => {
    const rejected = [
      "image/svg+xml",
      "application/x-msdownload",
      "text/x-evil",
      "video/mp4",
      "",
    ];
    for (const contentType of rejected) {
      expect(() =>
        ScreenshotInputSchema.parse({ ...base, contentType }),
      ).toThrow();
    }
  });

  it("accepts diff settings as a preset or as detectors", () => {
    expect(ScreenshotInputSchema.parse({ ...base, diff: "strict" }).diff).toBe(
      "strict",
    );
    const custom = {
      detectors: [{ colorThreshold: 0.1, minDiffArea: "3px" }],
    };
    expect(ScreenshotInputSchema.parse({ ...base, diff: custom }).diff).toEqual(
      custom,
    );
  });

  it("rejects diff settings sent with a legacy threshold", () => {
    const result = ScreenshotInputSchema.safeParse({
      ...base,
      diff: "strict",
      threshold: 0.2,
    });
    expect(result.error?.issues).toMatchObject([
      {
        path: ["threshold"],
        message:
          "Send either `diff` or `threshold`, not both. `threshold` is deprecated.",
      },
    ]);
  });
});
