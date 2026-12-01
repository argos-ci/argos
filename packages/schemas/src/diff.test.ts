import { describe, expect, it } from "vitest";

import {
  DIFF_PRESET_CONFIGS,
  DIFF_PRESETS,
  DiffConfigSchema,
  formatDiffArea,
  parseDiffArea,
  resolveDiffConfig,
} from "./diff";

describe("parseDiffArea", () => {
  it.each([
    ["20px", { pixels: 20, ratio: null }],
    ["0px", { pixels: 0, ratio: null }],
    ["3.2px", { pixels: 3.2, ratio: null }],
    ["0.5%", { pixels: null, ratio: 0.005 }],
    ["100%", { pixels: null, ratio: 1 }],
    ["min(20px, 0.02%)", { pixels: 20, ratio: 0.0002 }],
    ["min(0.02%,20px)", { pixels: 20, ratio: 0.0002 }],
    [" min( 5px , 1% ) ", { pixels: 5, ratio: 0.01 }],
  ])("reads %j", (value, expected) => {
    expect(parseDiffArea(value)).toEqual(expected);
  });

  it.each([
    "20",
    "20 px",
    "-1px",
    "1e3px",
    "101%",
    "px",
    "",
    "min(20px)",
    "min(20px, 30px)",
    "min(1%, 2%)",
    "max(20px, 1%)",
    "min(20px, 0.02%, 1%)",
  ])("rejects %j", (value) => {
    expect(parseDiffArea(value)).toBeNull();
  });
});

describe("formatDiffArea", () => {
  it.each(["20px", "0.5%", "min(20px, 0.02%)", "3.2px", "min(2px, 0.002%)"])(
    "writes %j back as it was read",
    (value) => {
      const area = parseDiffArea(value);
      expect(area).not.toBeNull();
      expect(area && formatDiffArea(area)).toBe(value);
    },
  );

  it("leaves out floating point noise", () => {
    expect(formatDiffArea({ pixels: 40 * 0.08, ratio: 0.0004 * 0.08 })).toBe(
      "min(3.2px, 0.0032%)",
    );
  });
});

describe("DiffConfigSchema", () => {
  it.each(DIFF_PRESETS)("accepts the %s preset", (preset) => {
    expect(DiffConfigSchema.parse(preset)).toBe(preset);
  });

  it("accepts custom detectors", () => {
    const config = {
      detectors: [
        { colorThreshold: 0.1, minDiffArea: "5px" },
        { colorThreshold: 0.0225, minDiffArea: "1%" },
      ],
      antialiasing: "subpixel",
    };
    expect(DiffConfigSchema.parse(config)).toEqual(config);
  });

  // Agents write these settings as often as people do: a rejection has to
  // say what to write instead.
  it.each([
    [
      "an unknown preset",
      "loose",
      [
        {
          path: [],
          message:
            'Use a preset ("strict", "sensitive", "standard", "tolerant", "relaxed") or an object with "detectors"',
        },
      ],
    ],
    [
      "a preset mixed with detectors",
      { preset: "strict", detectors: [] },
      [
        {
          path: ["preset"],
          message:
            'A preset is the whole value, like "strict", and cannot be combined with detectors',
        },
      ],
    ],
    [
      "an object without detectors",
      { antialiasing: "classic" },
      [
        {
          path: ["detectors"],
          message:
            "Use a list of detectors, each with colorThreshold and minDiffArea",
        },
      ],
    ],
    [
      "a color threshold written as a string",
      { detectors: [{ colorThreshold: "0.1", minDiffArea: "20px" }] },
      [
        {
          path: ["detectors", 0, "colorThreshold"],
          message: "Use a number between 0 and 1",
        },
      ],
    ],
    [
      "an unknown field",
      { detectors: [{ colorThreshold: 0.1, minDiffArea: "20px", area: 3 }] },
      [{ path: ["detectors", 0], message: 'Unrecognized key: "area"' }],
    ],
    [
      "no detector",
      { detectors: [] },
      [{ path: ["detectors"], message: "Use between 1 and 8 detectors" }],
    ],
    [
      "too many detectors",
      {
        detectors: Array.from({ length: 9 }, () => ({
          colorThreshold: 0.1,
          minDiffArea: "1px",
        })),
      },
      [{ path: ["detectors"], message: "Use between 1 and 8 detectors" }],
    ],
    [
      "an area without a unit",
      { detectors: [{ colorThreshold: 0.1, minDiffArea: "20" }] },
      [
        {
          path: ["detectors", 0, "minDiffArea"],
          message:
            'Use a pixel count like "20px", a share of the image like "0.5%", or the smaller of both like "min(20px, 0.02%)"',
        },
      ],
    ],
    [
      "a color threshold over 1",
      { detectors: [{ colorThreshold: 15, minDiffArea: "20px" }] },
      [
        {
          path: ["detectors", 0, "colorThreshold"],
          message: "Use a number between 0 and 1",
        },
      ],
    ],
    [
      "an unknown anti-aliasing mode",
      {
        detectors: [{ colorThreshold: 0.1, minDiffArea: "20px" }],
        antialiasing: "none",
      },
      [
        {
          path: ["antialiasing"],
          message: 'Use "classic", "subpixel" or "off"',
        },
      ],
    ],
  ])(
    "rejects %s with a message that says what to write",
    (_, value, issues) => {
      const result = DiffConfigSchema.safeParse(value);
      expect(
        result.error?.issues.map(({ path, message }) => ({ path, message })),
      ).toEqual(issues);
    },
  );
});

describe("resolveDiffConfig", () => {
  it("spells out a preset", () => {
    expect(resolveDiffConfig("strict")).toEqual(DIFF_PRESET_CONFIGS.strict);
  });

  it("defaults custom settings to the classic anti-aliasing", () => {
    expect(
      resolveDiffConfig({
        detectors: [{ colorThreshold: 0.1, minDiffArea: "5px" }],
      }),
    ).toEqual({
      antialiasing: "classic",
      detectors: [{ colorThreshold: 0.1, minDiffArea: "5px" }],
    });
  });

  it.each(DIFF_PRESETS)("gives the %s preset valid settings", (preset) => {
    expect(
      DiffConfigSchema.safeParse(DIFF_PRESET_CONFIGS[preset]).success,
    ).toBe(true);
  });
});
