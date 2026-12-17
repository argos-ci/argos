import { z } from "zod";

/**
 * The fields of a CTRF report (https://ctrf.io) that Argos reads, and the ones
 * Argos reporters add under `extra.argos`. Everything else is kept in the
 * stored file and ignored here.
 */

/** Epoch milliseconds. A report isn't refused for one that makes no sense. */
const CtrfStartSchema = z.number().optional().catch(undefined);

/** Most tests a report may list. */
const MAX_REPORT_TESTS = 100_000;

/**
 * CTRF is pre-1.0, and a minor version may change the fields read here (0.3
 * turned `suite` from a string into an array), so only versions checked
 * against these schemas are accepted.
 */
const SUPPORTED_SPEC_VERSION = /^0\.3\.\d+$/;

export function checkIsSupportedCtrfVersion(version: string): boolean {
  return SUPPORTED_SPEC_VERSION.test(version);
}

const CtrfStatusSchema = z.enum([
  "passed",
  "failed",
  "skipped",
  "pending",
  "other",
]);

const ArgosTestExtraSchema = z
  .object({
    /** The runner's project: a Playwright project, a Vitest project. */
    variant: z.string().max(255).nullish(),
    /** Which of the `--repeat-each` runs this is. */
    repeatIndex: z.number().int().min(0).max(32_767).optional(),
    /** `failed` for a test expected to fail (`test.fail()`). */
    expectedStatus: z.enum(["passed", "failed", "skipped"]).optional(),
  })
  .loose();

const CtrfTestSchema = z
  .object({
    name: z.string(),
    status: CtrfStatusSchema,
    /** The final attempt, in milliseconds. */
    duration: z.number().min(0),
    /** When the final attempt started. */
    start: CtrfStartSchema,
    /** Describe titles, outermost first. */
    suite: z.array(z.string()).optional(),
    filePath: z.string().max(1024).optional(),
    retries: z.number().int().min(0).optional(),
    /** The attempts before the final one. */
    retryAttempts: z
      .array(
        z
          .object({
            status: CtrfStatusSchema,
            duration: z.number().min(0).optional(),
            start: CtrfStartSchema,
          })
          .loose(),
      )
      .optional(),
    flaky: z.boolean().optional(),
    extra: z
      .object({ argos: ArgosTestExtraSchema.optional() })
      .loose()
      .optional(),
  })
  .loose();

export type CtrfTest = z.infer<typeof CtrfTestSchema>;

const ArgosFileSchema = z
  .object({
    filePath: z.string().max(1024),
    variant: z.string().max(255).nullish(),
    /** The tests of the file and its hooks, in milliseconds. */
    duration: z.number().min(0),
    /** What runs before the tests: environment, setup files, imports. */
    setupDuration: z.number().min(0).optional(),
  })
  .loose();

export type ArgosFile = z.infer<typeof ArgosFileSchema>;

export const CtrfReportSchema = z
  .object({
    reportFormat: z.literal("CTRF"),
    specVersion: z
      .string()
      .refine(checkIsSupportedCtrfVersion, "Unsupported CTRF version"),
    results: z
      .object({
        tool: z
          .object({ name: z.string().min(1), version: z.string().optional() })
          .loose(),
        summary: z
          .object({ start: z.number().min(0), stop: z.number().min(0) })
          .loose(),
        tests: z.array(CtrfTestSchema).max(MAX_REPORT_TESTS),
        extra: z
          .object({
            argos: z
              .object({
                files: z.array(ArgosFileSchema).optional(),
                /** Whether the shard ran the tests Argos durations gave it. */
                balanced: z.boolean().optional(),
                /** The tests the shard set out to run. */
                plannedTests: z.number().int().min(0).optional(),
              })
              .loose()
              .optional(),
          })
          .loose()
          .optional(),
      })
      .loose(),
  })
  .loose();

export type CtrfReport = z.infer<typeof CtrfReportSchema>;
