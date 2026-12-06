import { z } from "zod";

/**
 * Values of an enum as one comma-separated query parameter rather than a
 * repeated one: easier for an agent to build and for a human to read.
 */
export function commaSeparatedEnum<T extends z.ZodEnum>(
  schema: T,
  noun: string,
) {
  return z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (!value) {
        return undefined;
      }
      const parsed = z
        .array(schema)
        .safeParse(value.split(",").map((entry) => entry.trim()));
      if (!parsed.success) {
        ctx.addIssue({
          code: "custom",
          message: `Invalid ${noun}. Expected a comma-separated list of: ${schema.options.join(", ")}.`,
        });
        return z.NEVER;
      }
      return parsed.data;
    });
}
