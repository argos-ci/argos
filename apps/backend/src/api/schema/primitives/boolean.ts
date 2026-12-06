import { z } from "zod";

/** A `true` or `false` query parameter, `undefined` when omitted. */
export const BooleanQueryParamSchema = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true"));
