import { DiffConfigSchema } from "@argos/schemas/diff";
import type { JSONSchema } from "objection";
import { z } from "zod";

export const timestampsSchema = z.toJSONSchema(
  z.object({
    id: z.string().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  }),
  { io: "input" },
) as JSONSchema;

const JobStatusSchema = z.enum([
  "pending",
  "progress",
  "complete",
  "error",
  "aborted",
]);

export type JobStatus = z.infer<typeof JobStatusSchema>;

export const jobModelSchema = z.toJSONSchema(
  z.object({
    jobStatus: JobStatusSchema,
  }),
  { io: "input" },
) as JSONSchema;

/**
 * A `DiffConfig` column. Built without the registry, whose ids would turn the
 * shared parts into `$defs` references a model schema cannot resolve.
 */
export const diffConfigJsonSchema = z.toJSONSchema(
  DiffConfigSchema.nullable(),
  { io: "input", metadata: z.registry() },
) as JSONSchema;
