import { z } from "zod";

export const SuiteNameSchema = z.string().meta({
  description: "The suite, as its test reports name it.",
});

export const SuiteParamSchema = z.string().optional().meta({
  description: "Restrict to one suite, by the name its test reports give it.",
});

/** The CI run a test run belongs to, when the CI gives it. */
export const CiRunFields = {
  ciProvider: z.string().nullable().meta({
    description: "The CI provider, such as `github-actions`.",
  }),
  runId: z.string().nullable().meta({
    description: "The ID of the CI run.",
  }),
  runAttempt: z.int().nullable().meta({
    description: "The attempt number of the CI run.",
  }),
};
