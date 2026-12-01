import type { DiffOptions as IrisDiffOptions, Tier } from "@argos-ci/iris";
import {
  DEFAULT_DIFF_PRESET,
  DIFF_PRESET_CONFIGS,
  formatDiffArea,
  normalizeDiffConfig,
  parseDiffArea,
  resolveDiffConfig,
  roundDiffValue,
  type DiffArea,
  type DiffConfig,
  type DiffDetector,
} from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";

/**
 * What a comparison runs with: a configuration, or the legacy `threshold`,
 * which the engine scales its tiers by exactly as it always has. Writing it
 * as detectors would round them.
 */
export type DiffSettings = { config: DiffConfig } | { threshold: number };

type DiffSettingsSource = "screenshot" | "project";

/**
 * The settings a screenshot is compared with. The screenshot's own, sent by
 * the SDK, win over its project's.
 */
export function getDiffSettings(args: {
  screenshot: { diffConfig: DiffConfig | null; threshold: number | null };
  project: { diffConfig: DiffConfig | null };
}): { settings: DiffSettings; source: DiffSettingsSource } {
  const { screenshot, project } = args;
  if (screenshot.diffConfig !== null) {
    return {
      settings: { config: screenshot.diffConfig },
      source: "screenshot",
    };
  }
  if (screenshot.threshold !== null) {
    return {
      settings: { threshold: screenshot.threshold },
      source: "screenshot",
    };
  }
  return {
    settings: { config: project.diffConfig ?? DEFAULT_DIFF_PRESET },
    source: "project",
  };
}

function scaleDiffArea(area: DiffArea, scale: number): DiffArea {
  if (area.pixels === null) {
    return { pixels: null, ratio: area.ratio * scale };
  }
  if (area.ratio === null) {
    return { pixels: area.pixels * scale, ratio: null };
  }
  return { pixels: area.pixels * scale, ratio: area.ratio * scale };
}

/**
 * The engine scales the standard preset by `2 × threshold`, which makes
 * `threshold: 0.5` that preset.
 */
export function getLegacyThresholdDiffConfig(threshold: number): DiffConfig {
  const scale = threshold * 2;
  if (scale === 1) {
    return "standard";
  }
  return {
    antialiasing: "classic",
    detectors: DIFF_PRESET_CONFIGS.standard.detectors.map((detector) => {
      const area = parseDiffArea(detector.minDiffArea);
      invariant(area, "a preset's areas are valid");
      return {
        colorThreshold: roundDiffValue(detector.colorThreshold * scale),
        minDiffArea: formatDiffArea(scaleDiffArea(area, scale)),
      };
    }),
  };
}

/** The settings as a configuration, `null` when they are the default. */
export function getDiffSettingsConfig(
  settings: DiffSettings,
): DiffConfig | null {
  return normalizeDiffConfig(
    "threshold" in settings
      ? getLegacyThresholdDiffConfig(settings.threshold)
      : settings.config,
  );
}

/**
 * What a diff shows of the settings it was compared with: `stored` is what
 * the diff job recorded, and stands for the project's settings, since a
 * project changes them after its builds. A diff that was never computed,
 * like one between identical files, still shows its screenshot's.
 */
export function getDiffConfigOrigin(args: {
  stored: DiffConfig | null;
  screenshot: { diffConfig: DiffConfig | null; threshold: number | null };
}): { config: DiffConfig; source: DiffSettingsSource } | null {
  const { settings, source } = getDiffSettings({
    screenshot: args.screenshot,
    project: { diffConfig: args.stored },
  });
  const config = getDiffSettingsConfig(settings);
  return config ? { config, source } : null;
}

function toIrisTier(detector: DiffDetector): Tier {
  const area = parseDiffArea(detector.minDiffArea);
  invariant(area, "a detector's area is validated before it is stored");
  return {
    threshold: detector.colorThreshold,
    // A pixel count alone is a share of the whole image capped at the count.
    minScore: area.ratio ?? 1,
    ...(area.pixels !== null && { maxIgnoredPixels: area.pixels }),
  };
}

export function getIrisDiffOptions(
  settings: DiffSettings,
): Pick<IrisDiffOptions, "threshold" | "tiers" | "antialiasing"> {
  if ("threshold" in settings) {
    return { threshold: settings.threshold };
  }
  const { detectors, antialiasing } = resolveDiffConfig(settings.config);
  return {
    tiers: detectors.map(toIrisTier),
    antialiasing: antialiasing === "off" ? false : antialiasing,
  };
}
