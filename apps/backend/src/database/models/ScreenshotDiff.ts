import type { DiffConfig } from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import { ValidationError } from "objection";
import type { JSONSchema, Pojo, RelationMappings } from "objection";
import { z } from "zod";

import { Model } from "../util/model";
import type { JobStatus } from "../util/schemas";
import {
  diffConfigJsonSchema,
  jobModelSchema,
  timestampsSchema,
} from "../util/schemas";
import { Build } from "./Build";
import { File } from "./File";
import { Screenshot } from "./Screenshot";
import { Test } from "./Test";

const PixelRectSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
});

/** Consecutive rows of a screenshot, and where they start in the aligned view. */
const AlignedRowsSchema = z.object({
  sourceY: z.number().int().min(0),
  y: z.number().int().min(0),
  height: z.number().int().min(0),
});

/**
 * Content that moved rather than changed between the two screenshots, stored
 * as iris reports it. Coordinates are in the pixel space of the diff mask.
 */
const LayoutShiftSchema = z.object({
  segments: z.array(
    z.object({
      x: z.number().int().min(0),
      width: z.number().int().min(0),
      baseY: z.number().int().min(0),
      headY: z.number().int().min(0),
      height: z.number().int().min(0),
      dy: z.number().int(),
      /** Absent from shifts iris 1.0 found: it looked for vertical moves only. */
      dx: z.number().int().optional(),
    }),
  ),
  inserted: z.array(PixelRectSchema),
  removed: z.array(PixelRectSchema),
  /**
   * Areas of the mask that differ only because content moved. Absent from
   * shifts iris 1.0 found, where they are derived from the bands.
   */
  hidden: z.array(PixelRectSchema).optional(),
  shiftedPixels: z.number().int().min(0),
  /**
   * The two screenshots lined up, as iris reports them, when cutting them
   * across their whole width puts everything that moved side by side.
   */
  alignment: z
    .object({
      /** Rows of the aligned view. */
      height: z.number().int().min(0),
      base: z.array(AlignedRowsSchema),
      head: z.array(AlignedRowsSchema),
    })
    .optional(),
});

export type ScreenshotDiffLayoutShift = z.infer<typeof LayoutShiftSchema>;

const layoutShiftJsonSchema = z.toJSONSchema(LayoutShiftSchema.nullable(), {
  io: "input",
}) as JSONSchema;

/**
 * A text some words of which changed, as iris reports it. `removed` is in the
 * pixels of the base screenshot, `added` and `cut` in those of the compare one.
 */
const WordChangeSchema = z.object({
  /**
   * Where this text is in the mask: the one of `layoutShift.alignment` when
   * the screenshots are lined up, the diff's own otherwise.
   */
  hidden: z.array(PixelRectSchema),
  removed: z.array(PixelRectSchema),
  added: z.array(PixelRectSchema),
  /** Where removed words were, when none took their place. */
  cut: z.array(PixelRectSchema),
});

type ScreenshotDiffWordChange = z.infer<typeof WordChangeSchema>;

const wordChangesJsonSchema = z.toJSONSchema(
  z.array(WordChangeSchema).nullable(),
  { io: "input" },
) as JSONSchema;

export class ScreenshotDiff extends Model {
  static override tableName = "screenshot_diffs";

  static override get jsonAttributes() {
    return ["layoutShift", "wordChanges", "diffConfig"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      jobModelSchema,
      {
        type: "object",
        required: ["buildId", "baseScreenshotId", "compareScreenshotId"],
        properties: {
          buildId: { type: "string" },
          baseScreenshotId: { type: ["string", "null"] },
          compareScreenshotId: { type: ["string", "null"] },
          s3Id: { type: ["string", "null"] },
          fileId: { type: ["string", "null"] },
          alignedFileId: { type: ["string", "null"] },
          fingerprint: { type: ["string", "null"] },
          score: { type: ["number", "null"], minimum: 0, maximum: 1 },
          testId: { type: ["string", "null"] },
          group: { type: ["string", "null"] },
          ignored: { type: "boolean" },
          layoutShift: layoutShiftJsonSchema,
          wordChanges: wordChangesJsonSchema,
          diffConfig: diffConfigJsonSchema,
        },
      },
    ],
  };

  buildId!: string;
  baseScreenshotId!: string | null;
  compareScreenshotId!: string | null;
  s3Id!: string | null;
  fileId!: string | null;
  /**
   * The mask of the aligned view of a layout shift: the rows of the two
   * screenshots as `layoutShift.alignment` pairs them. Only filled with it.
   */
  alignedFileId!: string | null;
  /**
   * Fingerprint of the diff mask, like a "blurred" hash.
   * Only filled if a "fileId" is present.
   */
  fingerprint!: string | null;
  score!: number | null;
  jobStatus!: JobStatus;
  testId!: string | null;
  group!: string | null;
  ignored!: boolean;
  /**
   * Set only when moving content explains part of the mask, so the mask can
   * be shown without it.
   */
  layoutShift!: ScreenshotDiffLayoutShift | null;
  /**
   * Set only when words of the screenshots' texts changed, so each side can
   * show which, instead of a mask over them.
   */
  wordChanges!: ScreenshotDiffWordChange[] | null;
  /**
   * The diff settings this diff was computed with, `null` for the default.
   * Kept here because a project's settings change after its builds.
   */
  diffConfig!: DiffConfig | null;

  static override get relationMappings(): RelationMappings {
    return {
      build: {
        relation: Model.BelongsToOneRelation,
        modelClass: Build,
        join: {
          from: "screenshot_diffs.buildId",
          to: "builds.id",
        },
      },
      baseScreenshot: {
        relation: Model.BelongsToOneRelation,
        modelClass: Screenshot,
        join: {
          from: "screenshot_diffs.baseScreenshotId",
          to: "screenshots.id",
        },
      },
      compareScreenshot: {
        relation: Model.BelongsToOneRelation,
        modelClass: Screenshot,
        join: {
          from: "screenshot_diffs.compareScreenshotId",
          to: "screenshots.id",
        },
      },
      file: {
        relation: Model.HasOneRelation,
        modelClass: File,
        join: {
          from: "screenshot_diffs.fileId",
          to: "files.id",
        },
      },
      test: {
        relation: Model.BelongsToOneRelation,
        modelClass: Test,
        join: {
          from: "screenshot_diffs.testId",
          to: "tests.id",
        },
      },
    };
  }

  build?: Build;
  baseScreenshot?: Screenshot | null;
  compareScreenshot?: Screenshot | null;
  test?: Test | null;
  file?: File | null;

  static screenshotFailureRegexp = / \(failed\)\./;

  static selectDiffStatus = `
    CASE
      WHEN "compareScreenshotId" IS NULL
        THEN 'removed'
      WHEN "baseScreenshotId" IS NULL
        THEN
          CASE
            WHEN "name" ~ '${ScreenshotDiff.screenshotFailureRegexp.source}'
              THEN
                CASE
                  WHEN  (
                    -- Checks for absence of 'retry' and 'retries' or their values being null
                    (metadata->'test'->>'retry' IS NULL OR metadata->'test'->>'retries' IS NULL)
                    OR
                    -- Checks for 'retry' being equal to 'retries'
                    metadata->'test'->>'retry' = metadata->'test'->>'retries'
                  )
                  THEN 'failure'
                  ELSE 'retryFailure'
                END
            ELSE 'added'
          END
      WHEN "score" IS NOT NULL AND "score" > 0
        THEN
          CASE
            WHEN "ignored" IS true
              THEN 'ignored'
            ELSE 'changed'
          END
      ELSE 'unchanged'
    END
  `;

  static sortDiffByStatus = `
    CASE
      WHEN "compareScreenshotId" IS NULL
        THEN 3 -- removed
      WHEN "baseScreenshotId" IS NULL
        THEN
          CASE
            WHEN "compareScreenshot"."name" ~ '${ScreenshotDiff.screenshotFailureRegexp.source}'
              THEN
                CASE
                  WHEN  (
                    -- Checks for absence of 'retry' and 'retries' or their values being null
                    ("compareScreenshot".metadata->'test'->>'retry' IS NULL OR "compareScreenshot".metadata->'test'->>'retries' IS NULL)
                    OR
                    -- Checks for 'retry' being equal to 'retries'
                    "compareScreenshot".metadata->'test'->>'retry' = "compareScreenshot".metadata->'test'->>'retries'
                  )
                  THEN 0 -- failure
                  ELSE 5 -- retryFailure
                END
            ELSE 2 -- added
          END
      WHEN "score" IS NOT NULL AND "score" > 0
        THEN
          CASE
            WHEN "ignored" IS true
              THEN 6 -- ignored
            ELSE 1 -- changed
          END
      ELSE 4 -- unchanged
    END ASC
  `;

  $getDiffStatus = async (
    loadScreenshot?: (screenshotId: string) => Promise<Screenshot>,
  ) => {
    if (!this.compareScreenshotId) {
      return "removed";
    }

    if (!this.baseScreenshotId) {
      const compareScreenshot = await (() => {
        if (this.compareScreenshot) {
          return this.compareScreenshot;
        }
        invariant(
          loadScreenshot,
          "compareScreenshot is not loaded and no loader is provided",
        );
        return loadScreenshot(this.compareScreenshotId);
      })();

      const { name, metadata } = compareScreenshot;
      return ScreenshotDiff.screenshotFailureRegexp.test(name)
        ? metadata?.test?.retry == null ||
          metadata?.test?.retries == null ||
          metadata.test.retry === metadata.test.retries
          ? "failure"
          : "retryFailure"
        : "added";
    }

    if (this.score === null) {
      return "pending";
    }

    if (this.score > 0) {
      if (this.ignored) {
        return "ignored";
      }
      return "changed";
    }
    return "unchanged";
  };

  override $parseDatabaseJson(json: Pojo) {
    const newJson = super.$parseDatabaseJson(json);

    if (typeof newJson["score"] === "string") {
      newJson["score"] = Number(newJson["score"]);
    }

    return newJson;
  }

  override $afterValidate(json: Pojo) {
    if (
      json["baseScreenshotId"] &&
      json["baseScreenshotId"] === json["compareScreenshotId"]
    ) {
      throw new ValidationError({
        type: "ModelValidation",
        message: "The base screenshot should be different to the compare one.",
      });
    }
  }
}
