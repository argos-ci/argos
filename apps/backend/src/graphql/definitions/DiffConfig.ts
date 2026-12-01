import {
  CustomDiffConfigSchema,
  resolveDiffConfig,
  type DiffAntialiasing,
  type DiffConfig,
  type DiffPreset,
} from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import {
  IDiffAntialiasing,
  IDiffPreset,
  type IDiffConfigInput,
  type IResolvers,
} from "../__generated__/resolver-types";
import { badUserInput } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  "Named diff settings, from the most sensitive to the least"
  enum DiffPreset {
    strict
    sensitive
    standard
    tolerant
    relaxed
  }

  "How pixels that differ only by anti-aliasing are told apart"
  enum DiffAntialiasing {
    classic
    subpixel
    off
  }

  "Fires when at least minDiffArea of the image changed color by more than colorThreshold"
  type DiffDetector {
    colorThreshold: Float!
    "A pixel count like 20px, a share like 0.5%, or the smaller of both like min(20px, 0.02%)"
    minDiffArea: String!
  }

  "How screenshots are compared"
  type DiffConfig {
    "The preset, or null for custom detectors"
    preset: DiffPreset
    "What the comparison runs, a preset's included"
    detectors: [DiffDetector!]!
    antialiasing: DiffAntialiasing!
  }

  input DiffDetectorInput {
    colorThreshold: Float!
    minDiffArea: String!
  }

  input CustomDiffConfigInput {
    detectors: [DiffDetectorInput!]!
    antialiasing: DiffAntialiasing
  }

  "A preset or custom detectors, exactly one"
  input DiffConfigInput @oneOf {
    preset: DiffPreset
    custom: CustomDiffConfigInput
  }

  "Where the settings of a screenshot diff came from"
  enum DiffConfigSource {
    "Sent by the SDK with the screenshot"
    screenshot
    "The project's settings"
    project
  }
`;

const GRAPHQL_DIFF_PRESETS: Record<DiffPreset, IDiffPreset> = {
  strict: IDiffPreset.Strict,
  sensitive: IDiffPreset.Sensitive,
  standard: IDiffPreset.Standard,
  tolerant: IDiffPreset.Tolerant,
  relaxed: IDiffPreset.Relaxed,
};

const GRAPHQL_DIFF_ANTIALIASING: Record<DiffAntialiasing, IDiffAntialiasing> = {
  classic: IDiffAntialiasing.Classic,
  subpixel: IDiffAntialiasing.Subpixel,
  off: IDiffAntialiasing.Off,
};

const DIFF_PRESETS_FROM_GRAPHQL: Record<IDiffPreset, DiffPreset> = {
  [IDiffPreset.Strict]: "strict",
  [IDiffPreset.Sensitive]: "sensitive",
  [IDiffPreset.Standard]: "standard",
  [IDiffPreset.Tolerant]: "tolerant",
  [IDiffPreset.Relaxed]: "relaxed",
};

/**
 * Read a GraphQL `DiffConfigInput` as a `DiffConfig`. Custom detectors are
 * checked against the schema the REST API and the SDKs use, and a rejection
 * names the field as the settings form does.
 */
export function fromGraphQLDiffConfigInput(
  input: IDiffConfigInput,
): DiffConfig {
  if (input.preset) {
    return DIFF_PRESETS_FROM_GRAPHQL[input.preset];
  }
  const result = CustomDiffConfigSchema.safeParse({
    detectors: input.custom.detectors,
    antialiasing: input.custom.antialiasing ?? undefined,
  });
  if (!result.success) {
    const [issue] = result.error.issues;
    invariant(issue, "a failed parse has an issue");
    throw badUserInput(issue.message, { field: issue.path.join(".") });
  }
  return result.data;
}

export const resolvers: IResolvers = {
  DiffConfig: {
    preset: (config) =>
      typeof config === "string" ? GRAPHQL_DIFF_PRESETS[config] : null,
    detectors: (config) => resolveDiffConfig(config).detectors,
    antialiasing: (config) =>
      GRAPHQL_DIFF_ANTIALIASING[resolveDiffConfig(config).antialiasing],
  },
};
