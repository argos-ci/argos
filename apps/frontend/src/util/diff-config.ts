import {
  DIFF_PRESET_CONFIGS,
  DiffAreaSchema,
  DiffDetectorSchema,
  type ResolvedDiffConfig,
} from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import {
  ArmchairIcon,
  FeatherIcon,
  MicroscopeIcon,
  ScaleIcon,
  ScanEyeIcon,
  type LucideIcon,
} from "lucide-react";
import type { z } from "zod";

import { DiffAntialiasing, DiffPreset } from "@/gql/graphql";

/** The presets, from the most sensitive to the least, as people pick them. */
export const DIFF_PRESET_OPTIONS: {
  value: DiffPreset;
  label: string;
  description: string;
  icon: LucideIcon;
  config: ResolvedDiffConfig;
}[] = [
  {
    value: DiffPreset.Strict,
    label: "Strict",
    icon: MicroscopeIcon,
    config: DIFF_PRESET_CONFIGS.strict,
    description:
      "Every changed pixel, except anti-aliasing. For components and icons that render the same every time.",
  },
  {
    value: DiffPreset.Sensitive,
    label: "Sensitive",
    icon: ScanEyeIcon,
    config: DIFF_PRESET_CONFIGS.sensitive,
    description:
      "Changes from 5 pixels, including a one-shade color change on a small element. Photos may report compression noise.",
  },
  {
    value: DiffPreset.Standard,
    label: "Standard",
    icon: ScaleIcon,
    config: DIFF_PRESET_CONFIGS.standard,
    description:
      "Changes from 20 pixels, and faint color changes over 3% of the screenshot. The default.",
  },
  {
    value: DiffPreset.Tolerant,
    label: "Tolerant",
    icon: FeatherIcon,
    config: DIFF_PRESET_CONFIGS.tolerant,
    description:
      "Changes from 50 pixels, and faint color changes over 10% of the screenshot.",
  },
  {
    value: DiffPreset.Relaxed,
    label: "Relaxed",
    icon: ArmchairIcon,
    config: DIFF_PRESET_CONFIGS.relaxed,
    description:
      "Changes from 200 pixels, and faint color changes over a quarter of the screenshot. For charts, maps and photos.",
  },
];

export function getDiffPresetOption(preset: DiffPreset) {
  const option = DIFF_PRESET_OPTIONS.find((option) => option.value === preset);
  invariant(option, "every preset has an option");
  return option;
}

export const DIFF_ANTIALIASING_OPTIONS: {
  value: DiffAntialiasing;
  label: string;
  description: string;
}[] = [
  {
    value: DiffAntialiasing.Classic,
    label: "Classic",
    description:
      "Ignores pixels that differ only by anti-aliasing, as Argos always has.",
  },
  {
    value: DiffAntialiasing.Subpixel,
    label: "Subpixel",
    description:
      "Also ignores re-hinted text and edges over gradients, but reports recolored edges.",
  },
  {
    value: DiffAntialiasing.Off,
    label: "Off",
    description: "Counts every pixel that differs.",
  },
];

function validateWith(schema: z.ZodType, value: unknown): true | string {
  const result = schema.safeParse(value);
  if (result.success) {
    return true;
  }
  const [issue] = result.error.issues;
  invariant(issue, "Expected a validation issue");
  return issue.message;
}

/** `validate` rules for a detector's fields, refusing what the API refuses. */
export function validateColorThreshold(value: string): true | string {
  return validateWith(
    DiffDetectorSchema.shape.colorThreshold,
    value.trim() === "" ? undefined : Number(value),
  );
}

export function validateMinDiffArea(value: string): true | string {
  return validateWith(DiffAreaSchema, value);
}
