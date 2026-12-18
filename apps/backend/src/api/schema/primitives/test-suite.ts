import { z } from "zod";

export const SuiteNameSchema = z.string().meta({
  description: "The suite, as its test reports name it.",
});

export const SuiteParamSchema = z.string().optional().meta({
  description: "Restrict to one suite, by the name its test reports give it.",
});
