import { z } from "zod";

export const ChangeSchema = z
  .object({
    id: z.string().meta({
      description:
        "Unique identifier of the change (a visual test and fingerprint pair). Use it with the ignore/unignore endpoints.",
    }),
    ignored: z.boolean().meta({
      description:
        "Whether this change is currently ignored. Ignored changes no longer require review and are automatically approved.",
    }),
    occurrences: z.number().meta({
      description:
        "Number of auto-approved builds that saw this change over the metrics period. A high count for a recurring change is a strong flakiness signal.",
    }),
  })
  .meta({
    description:
      "A visual test change: a specific visual difference (fingerprint) of a visual test that can be ignored to silence flaky changes.",
    id: "Change",
  });
