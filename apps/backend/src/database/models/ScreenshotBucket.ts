import type { RelationMappings } from "objection";

import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import type { BuildMode } from "./Build";
import { Project } from "./Project";
import { Screenshot } from "./Screenshot";

export class ScreenshotBucket extends Model {
  static override tableName = "screenshot_buckets";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["name", "commit", "branch", "complete", "valid"],
        properties: {
          name: { type: ["string", "null"] },
          commit: {
            type: ["string", "null"],
            pattern: GIT_COMMIT_SHA_REGEX.source,
          },
          branch: { type: ["string", "null"] },
          projectId: { type: "string" },
          screenshotCount: {
            anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }],
          },
          storybookScreenshotCount: {
            anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }],
          },
          mode: { type: "string", enum: ["ci", "monitoring"] },
          complete: { type: "boolean" },
          completedAt: { type: ["string", "null"] },
          uploadedScreenshotCount: { type: "integer", minimum: 0 },
          uploadedStorybookScreenshotCount: { type: "integer", minimum: 0 },
          lastUploadAt: { type: ["string", "null"] },
          valid: { type: "boolean" },
        },
      },
    ],
  };

  /**
   * The name of the screenshot bucket, identic to the build name. Null, as are
   * `commit` and `branch`, once its project is purged: see
   * `BuildScreenshotBucket`.
   */
  name!: string | null;

  /**
   * The commit hash of the build.
   */
  commit!: string | null;

  /**
   * The branch of the build.
   */
  branch!: string | null;

  /**
   * The project ID of the build.
   */
  projectId!: string;

  /**
   * The number of screenshots in the bucket (including Storybook screenshots),
   * leaving out the ARIA snapshots attached to one: those are free, see
   * `checkIsAttachedAriaSnapshot`. Buckets completed before they were free
   * count them.
   */
  screenshotCount!: number;

  /**
   * The number of Storybook screenshots in the bucket.
   */
  storybookScreenshotCount!: number;

  /**
   * The mode of the build.
   */
  mode!: BuildMode;

  /**
   * True if screenshots from all shards have been uploaded.
   */
  complete!: boolean;

  /**
   * When the bucket was completed. Null until then, and on buckets completed
   * before it was recorded: see `bucketBilledAt`.
   */
  completedAt!: string | null;

  /**
   * Screenshots stored so far, Storybook ones included and attached ARIA
   * snapshots left out, and when the last ones arrived. Billing reads
   * `screenshotCount`, set when the build is finalized; the plan and spend
   * limits also read these while the bucket is open, see
   * `Account.$getOpenUploadCountSince`.
   */
  uploadedScreenshotCount!: number;
  uploadedStorybookScreenshotCount!: number;
  lastUploadAt!: string | null;

  /**
   * True if the bucket is valid.
   * A bucket is considered valid if it's created from a "passed" test suite.
   */
  valid!: boolean;

  static override get relationMappings(): RelationMappings {
    return {
      screenshots: {
        relation: Model.HasManyRelation,
        modelClass: Screenshot,
        join: {
          from: "screenshot_buckets.id",
          to: "screenshots.screenshotBucketId",
        },
      },
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: {
          from: "screenshot_buckets.projectId",
          to: "projects.id",
        },
      },
    };
  }

  screenshots?: Screenshot[];
  project?: Project;
}

/**
 * A bucket some build compares. The purge clears a bucket's name, commit and
 * branch once it deleted the project's builds, so a build's buckets keep them.
 */
export type BuildScreenshotBucket = ScreenshotBucket & {
  name: string;
  commit: string;
  branch: string;
};

export function checkIsBuildScreenshotBucket(
  bucket: ScreenshotBucket,
): bucket is BuildScreenshotBucket {
  return (
    bucket.name !== null && bucket.commit !== null && bucket.branch !== null
  );
}

/**
 * A bucket's Storybook count, never above the bucket's own total.
 *
 * The two counters used to be written by two separate queries, so buckets from
 * back then can hold more Storybook screenshots than screenshots at all. Left
 * unclamped, the non-Storybook half of any split comes out negative.
 */
export function clampedStorybookCount(alias: "sb" | "screenshot_buckets") {
  return `least(coalesce(${alias}."storybookScreenshotCount", 0), coalesce(${alias}."screenshotCount", 0))`;
}

/**
 * When a bucket counts towards its account's usage: when it was completed, so
 * a build opened before a billing period ends and finished after it is billed
 * in the period it finished. Buckets completed before `completedAt` existed
 * stay in the period of their creation, where they were billed.
 *
 * `screenshot_buckets_projectid_billedat_index` indexes this exact expression.
 */
export function bucketBilledAt(alias: "sb" | "screenshot_buckets") {
  return `coalesce(${alias}."completedAt", ${alias}."createdAt")`;
}
