import { BuildMetadataSchema } from "@argos/schemas/build-metadata";
import { BuildStatsSchema } from "@argos/schemas/build-stats";
import {
  BuildAggregatedStatusSchema,
  BuildConclusionSchema,
} from "@argos/schemas/build-status";
import { BuildTypeSchema } from "@argos/schemas/build-type";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import {
  getBuildNotificationTypeFromBuildStatus,
  getNotificationPayload,
  NotificationPayloadSchema,
} from "@/build-notification";
import { getBuildCommitSha } from "@/build/commit";
import {
  Build,
  checkIsBuildScreenshotBucket,
  ScreenshotBucket,
} from "@/database/models";
import { queryBuilds, resolveBuildsFilters } from "@/database/services/build";

import { GitCommitShaSchema } from "./git";
import { PageParamsSchema } from "./pagination";

export const BuildListParamsSchema = PageParamsSchema.extend({
  head: z.string().min(1).optional().meta({
    description:
      "Only return the builds of this exact branch. To list the builds of a pull request, pass its head branch.",
  }),
  headSha: GitCommitShaSchema.optional().meta({
    description:
      "Only return the builds whose head commit is this full SHA: the head commit of the pull request, or the commit of the build outside a pull request.",
  }),
  search: z.string().min(1).optional().meta({
    description:
      "Search builds by name, branch (substring) or commit (prefix).",
  }),
  author: z.string().min(1).optional().meta({
    description:
      "Only return the builds whose pull request was opened by this GitHub login (case-sensitive). Builds without a GitHub pull request are left out.",
    example: "octocat",
  }),
  distinctName: z
    .string()
    .optional()
    .transform((v) => {
      if (v === "true") {
        return true;
      }
      if (v === "false") {
        return false;
      }
      return null;
    })
    .meta({
      description:
        "Only return the latest build of each name, among the builds the other filters match.",
    }),
});

/**
 * List builds for a project with optional branch, commit, author, and
 * deduplication filters applied for the API response.
 */
export async function listBuilds(
  ctx: {
    projectId: string;
  },
  params: z.infer<typeof BuildListParamsSchema>,
) {
  const { head, headSha, search, author, distinctName, page, perPage } = params;
  const filterQuery = queryBuilds({
    projectId: ctx.projectId,
    filters: await resolveBuildsFilters({
      projectId: ctx.projectId,
      filters: { branch: head, commit: headSha, search, author },
    }),
  }).select("builds.id");

  if (distinctName) {
    filterQuery
      .distinctOn("builds.name")
      .orderBy("builds.name")
      .orderBy("builds.id", "desc");
  }

  return Build.query()
    .withGraphFetched(
      "[project.account, compareScreenshotBucket, baseScreenshotBucket]",
    )
    .whereIn("builds.id", filterQuery)
    .orderBy("builds.id", "desc")
    .page(page - 1, perPage);
}

export const BuildIdSchema = z.string().meta({
  description: "A unique identifier for the build",
  example: "12345",
  id: "BuildId",
});

export const BuildGitReferenceSchema = z
  .object({
    sha: GitCommitShaSchema.meta({
      description: "The commit SHA",
    }),
    branch: z.string().meta({
      description: "The branch name",
    }),
  })
  .meta({
    description: "Git reference",
    id: "BuildGitReference",
  });

export const BuildNumber = z
  .string()
  .transform((value) => z.coerce.number().int().min(1).parse(value))
  .meta({
    description: "The build number",
    example: 42,
    id: "BuildNumber",
  });

export const BuildSchema = z
  .object({
    id: BuildIdSchema,
    // Not `BuildNumber`: that schema parses the *path parameter* (a string
    // transformed into a number) and cannot describe a response field.
    number: z.int().min(1).meta({
      description: "The build number",
      example: 42,
    }),
    name: z.string().meta({
      description:
        'The build name, which tells apart several builds on one commit. "default" when the build was created without one.',
      example: "default",
    }),
    type: BuildTypeSchema.nullable().meta({
      description:
        'How Argos compared the build: "check" against a baseline, "reference" auto-approved (built on an auto-approved branch), "orphan" with no baseline found, "skipped" with nothing compared and always green. Null until Argos compares the build.',
    }),
    subset: z.boolean().meta({
      description:
        'Whether the build uploaded only some of the snapshots. The ones it left out count as "removed" in `stats` but need no review, and the build is not eligible as a baseline.',
    }),
    head: BuildGitReferenceSchema.meta({
      description: "The head reference of the build",
    }),
    base: BuildGitReferenceSchema.nullable().meta({
      description: "The base reference of the build",
    }),
    status: BuildAggregatedStatusSchema.meta({
      description:
        'The review outcome ("accepted" or "rejected") if there is one, otherwise the conclusion, otherwise where processing stands. "no-changes" and "accepted" pass. "changes-detected" waits for a review, except on an auto-approved build, which passes. "pending" waits for uploads or for its turn, "progress" is being compared, "expired" was still pending after 2 hours, "error" could not be compared, and "aborted" was stopped because the account could take no more screenshots.',
    }),
    conclusion: BuildConclusionSchema.nullable().meta({
      description:
        "What the comparison found, whatever the review says. Null until the comparison is done.",
    }),
    stats: BuildStatsSchema.nullable().meta({
      description: "Stats of the diffs present in the build",
    }),
    metadata: BuildMetadataSchema.nullable(),
    url: z.url().meta({
      description: "The URL of the build",
    }),
    notification: NotificationPayloadSchema.nullable().meta({
      description: "The notification payload for the build",
    }),
  })
  .meta({
    description: "Build",
    id: "Build",
  });

/**
 * Serialize a list of builds into the public API shape, fetching any missing
 * bucket relations needed to build git references, URLs, and notifications.
 */
export async function serializeBuilds(
  builds: Build[],
): Promise<z.infer<typeof BuildSchema>[]> {
  const missingBucketIds = builds.reduce<string[]>(
    (missingBucketIds, build) => {
      if (
        !build.compareScreenshotBucket &&
        !missingBucketIds.includes(build.compareScreenshotBucketId)
      ) {
        missingBucketIds.push(build.compareScreenshotBucketId);
      }
      if (
        build.baseScreenshotBucketId &&
        !build.baseScreenshotBucket &&
        !missingBucketIds.includes(build.baseScreenshotBucketId)
      ) {
        missingBucketIds.push(build.baseScreenshotBucketId);
      }
      return missingBucketIds;
    },
    [],
  );

  const [missingScreenshotBuckets, statuses, urls] = await Promise.all([
    missingBucketIds.length > 0
      ? ScreenshotBucket.query().whereIn("id", missingBucketIds)
      : [],
    Build.getAggregatedBuildStatuses(builds),
    Promise.all(builds.map(async (build) => build.getUrl())),
  ]);

  const screenshotBucketsById = new Map(
    missingScreenshotBuckets.map((bucket) => {
      invariant(
        checkIsBuildScreenshotBucket(bucket),
        "A build's screenshot bucket was cleared",
      );
      return [bucket.id, bucket] as const;
    }),
  );

  const notificationPayloads = await Promise.all(
    builds.map((build, i) => {
      const status = statuses[i];
      invariant(status, "Status should be fetched for all builds");
      const buildNotificationType =
        getBuildNotificationTypeFromBuildStatus(status);
      if (!buildNotificationType) {
        return null;
      }
      return getNotificationPayload({
        buildNotification: { type: buildNotificationType },
        build,
      });
    }),
  );

  return builds.map((build, i) => {
    const compareScreenshotBucket =
      build.compareScreenshotBucket ??
      screenshotBucketsById.get(build.compareScreenshotBucketId);
    const baseScreenshotBucket = build.baseScreenshotBucketId
      ? (build.baseScreenshotBucket ??
        screenshotBucketsById.get(build.baseScreenshotBucketId))
      : null;
    invariant(
      compareScreenshotBucket,
      "Compare screenshot bucket should be fetched for all builds",
    );
    const status = statuses[i];
    invariant(status, "Status should be fetched for all builds");
    const url = urls[i];
    invariant(url, "URL should be fetched for all builds");
    const notificationPayload = notificationPayloads[i];
    invariant(
      notificationPayload !== undefined,
      "Notification payload should be fetched for all builds",
    );
    return {
      id: build.id,
      number: build.number,
      name: build.name,
      type: build.type,
      subset: build.subset,
      head: {
        sha: getBuildCommitSha(build, compareScreenshotBucket),
        branch: compareScreenshotBucket.branch,
      },
      base: baseScreenshotBucket
        ? {
            sha: baseScreenshotBucket.commit,
            branch: baseScreenshotBucket.branch,
          }
        : null,
      metadata: build.metadata,
      stats: build.getStats(),
      status,
      conclusion: build.conclusion,
      url,
      notification: notificationPayload,
    };
  });
}

/**
 * Serialize a single build into the public API shape.
 */
export async function serializeBuild(
  build: Build,
): Promise<z.infer<typeof BuildSchema>> {
  const [response] = await serializeBuilds([build]);
  invariant(response);
  return response;
}
