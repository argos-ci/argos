import { z } from "zod";

/** Named diff settings, from the most sensitive to the least. */
export const DIFF_PRESETS = [
  "strict",
  "sensitive",
  "standard",
  "tolerant",
  "relaxed",
] as const;

export type DiffPreset = (typeof DIFF_PRESETS)[number];

/** What applies when neither the screenshot nor its project sets anything. */
export const DEFAULT_DIFF_PRESET: DiffPreset = "standard";

const DIFF_ANTIALIASING = ["classic", "subpixel", "off"] as const;

export type DiffAntialiasing = (typeof DIFF_ANTIALIASING)[number];

/** Most detectors the diff engine evaluates in one scan. */
export const MAX_DIFF_DETECTORS = 8;

/**
 * A `minDiffArea`, parsed: a number of pixels, a share of the image between 0
 * and 1, or both, in which case the smaller of the two applies.
 */
export type DiffArea =
  | { pixels: number; ratio: null }
  | { pixels: null; ratio: number }
  | { pixels: number; ratio: number };

const AMOUNT = /^(\d+(?:\.\d+)?)(px|%)$/;
const SMALLER_OF = /^min\(([^,]+),([^,]+)\)$/;

type Amount = { unit: "px"; pixels: number } | { unit: "%"; ratio: number };

function parseAmount(value: string): Amount | null {
  const match = AMOUNT.exec(value.trim());
  if (!match) {
    return null;
  }
  const [, number, unit] = match;
  if (unit === "%") {
    // Read from the decimal itself, so "0.02%" is the double nearest 0.0002,
    // which a division by 100 does not promise.
    const ratio = Number(`${number}e-2`);
    return ratio <= 1 ? { unit: "%", ratio } : null;
  }
  return { unit: "px", pixels: Number(number) };
}

/**
 * Parse a `minDiffArea`: `"20px"`, `"0.5%"`, or `"min(20px, 0.02%)"`. Returns
 * `null` when the value is none of these.
 */
export function parseDiffArea(value: string): DiffArea | null {
  const smallerOf = SMALLER_OF.exec(value.trim());
  if (smallerOf) {
    const [, first, second] = smallerOf;
    const a = parseAmount(first ?? "");
    const b = parseAmount(second ?? "");
    if (a?.unit === "px" && b?.unit === "%") {
      return { pixels: a.pixels, ratio: b.ratio };
    }
    if (a?.unit === "%" && b?.unit === "px") {
      return { pixels: b.pixels, ratio: a.ratio };
    }
    // Two pixel counts or two shares: the smaller one alone says the same.
    return null;
  }
  const amount = parseAmount(value);
  if (!amount) {
    return null;
  }
  return amount.unit === "px"
    ? { pixels: amount.pixels, ratio: null }
    : { pixels: null, ratio: amount.ratio };
}

/** Round away the noise floating point arithmetic leaves in a value. */
export function roundDiffValue(value: number): number {
  return Number(value.toPrecision(6));
}

/** Write a parsed area back in the form `parseDiffArea` reads. */
export function formatDiffArea(area: DiffArea): string {
  if (area.ratio === null) {
    return `${roundDiffValue(area.pixels)}px`;
  }
  const percent = `${roundDiffValue(area.ratio * 100)}%`;
  return area.pixels === null
    ? percent
    : `min(${roundDiffValue(area.pixels)}px, ${percent})`;
}

const DIFF_AREA_ERROR =
  'Use a pixel count like "20px", a share of the image like "0.5%", or the smaller of both like "min(20px, 0.02%)"';

export const DiffAreaSchema = z
  .string({ error: DIFF_AREA_ERROR })
  .refine((value) => parseDiffArea(value) !== null, { error: DIFF_AREA_ERROR })
  .meta({
    description:
      'How much of the image must differ for the detector to fire: a pixel count like "20px", a share of the compared image like "0.5%", or the smaller of both like "min(20px, 0.02%)". Pixels are pixels of the screenshot file. A change of exactly this size is reported.',
    examples: ["20px", "0.5%", "min(20px, 0.02%)"],
  });

const COLOR_THRESHOLD_ERROR = "Use a number between 0 and 1";

export const DiffDetectorSchema = z
  .strictObject(
    {
      colorThreshold: z
        .number({ error: COLOR_THRESHOLD_ERROR })
        .min(0, { error: COLOR_THRESHOLD_ERROR })
        .max(1, { error: COLOR_THRESHOLD_ERROR })
        .meta({
          description:
            "How much a pixel's color must change to count, from 0 (any change) to 1 (nothing counts). Brightness counts most and blue least: for grays, 0.15 is a step of 40 out of 255.",
        }),
      minDiffArea: DiffAreaSchema,
    },
    {
      // Only for a detector that is not an object: an unknown key keeps the
      // message that names it.
      error: (issue) =>
        issue.code === "invalid_type"
          ? "Use an object with colorThreshold and minDiffArea"
          : undefined,
    },
  )
  .meta({
    id: "DiffDetector",
    description:
      "Fires when at least `minDiffArea` of the image changed color by more than `colorThreshold`.",
  });

export type DiffDetector = z.infer<typeof DiffDetectorSchema>;

const DETECTOR_COUNT_ERROR = `Use between 1 and ${MAX_DIFF_DETECTORS} detectors`;

export const CustomDiffConfigSchema = z
  .strictObject({
    detectors: z
      .array(DiffDetectorSchema, {
        error:
          "Use a list of detectors, each with colorThreshold and minDiffArea",
      })
      .min(1, { error: DETECTOR_COUNT_ERROR })
      .max(MAX_DIFF_DETECTORS, { error: DETECTOR_COUNT_ERROR })
      .meta({
        description:
          "A screenshot is reported as changed when any detector fires. When several fire, the mask comes from the one that found the most pixels.",
      }),
    antialiasing: z
      .enum(DIFF_ANTIALIASING, {
        error: 'Use "classic", "subpixel" or "off"',
      })
      .optional()
      .meta({
        description:
          'How pixels that differ only by anti-aliasing are told apart: "classic" (default) ignores them the way Argos always has, "subpixel" also sees through re-hinted text and edges over gradients but reports recolored edges, "off" counts every pixel.',
      }),
  })
  .meta({
    id: "CustomDiffConfig",
    description: "Diff settings chosen detector by detector.",
  });

const DiffPresetSchema = z.enum(DIFF_PRESETS).meta({
  id: "DiffPreset",
  description:
    "Named diff settings, from the most sensitive to the least: `strict` reports every changed pixel, `standard` is the default, `relaxed` suits charts, maps and photos.",
});

const DiffConfigUnionSchema = z.union(
  [DiffPresetSchema, CustomDiffConfigSchema],
  {
    error: `Use a preset (${DIFF_PRESETS.map((preset) => `"${preset}"`).join(", ")}) or an object with "detectors"`,
  },
);

export const DiffConfigSchema = z
  // A union reports a bare error when a branch fails on a type (a missing
  // field, an unknown anti-aliasing mode), so an object is checked against the
  // custom settings alone, whose errors name the field to fix.
  .preprocess((value, ctx) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }
    if ("preset" in value) {
      ctx.addIssue({
        code: "custom",
        path: ["preset"],
        input: value,
        message:
          'A preset is the whole value, like "strict", and cannot be combined with detectors',
      });
      return value;
    }
    const result = CustomDiffConfigSchema.safeParse(value);
    for (const issue of result.error?.issues ?? []) {
      ctx.addIssue({
        code: "custom",
        path: issue.path,
        input: value,
        message: issue.message,
      });
    }
    return value;
  }, DiffConfigUnionSchema)
  .meta({
    id: "DiffConfig",
    description:
      "How screenshots are compared: a preset name, or custom settings with `detectors`, never both.",
  });

export type DiffConfig = z.infer<typeof DiffConfigSchema>;

/** A diff configuration with every value spelled out. */
export type ResolvedDiffConfig = {
  detectors: DiffDetector[];
  antialiasing: DiffAntialiasing;
};

/**
 * What each preset compares with. Published values are frozen: a project
 * picks a preset for what it does, and its ignored changes are keyed on the
 * masks it produces.
 */
export const DIFF_PRESET_CONFIGS: Record<DiffPreset, ResolvedDiffConfig> = {
  strict: {
    antialiasing: "classic",
    detectors: [{ colorThreshold: 0, minDiffArea: "1px" }],
  },
  sensitive: {
    antialiasing: "classic",
    detectors: [
      { colorThreshold: 0.1, minDiffArea: "min(5px, 0.005%)" },
      { colorThreshold: 0.0225, minDiffArea: "1%" },
    ],
  },
  // What Argos compared with before presets existed.
  standard: {
    antialiasing: "classic",
    detectors: [
      { colorThreshold: 0.15, minDiffArea: "min(20px, 0.02%)" },
      { colorThreshold: 0.0225, minDiffArea: "3%" },
    ],
  },
  tolerant: {
    antialiasing: "classic",
    detectors: [
      { colorThreshold: 0.2, minDiffArea: "min(50px, 0.05%)" },
      { colorThreshold: 0.0225, minDiffArea: "10%" },
    ],
  },
  relaxed: {
    antialiasing: "classic",
    detectors: [
      { colorThreshold: 0.3, minDiffArea: "min(200px, 0.2%)" },
      { colorThreshold: 0.0225, minDiffArea: "25%" },
    ],
  },
};

/**
 * A configuration as it is stored: `null` for the default, so a project that
 * never chose one follows it.
 */
export function normalizeDiffConfig(config: DiffConfig): DiffConfig | null {
  return config === DEFAULT_DIFF_PRESET ? null : config;
}

export function resolveDiffConfig(config: DiffConfig): ResolvedDiffConfig {
  if (typeof config === "string") {
    return DIFF_PRESET_CONFIGS[config];
  }
  return {
    detectors: config.detectors,
    antialiasing: config.antialiasing ?? "classic",
  };
}
