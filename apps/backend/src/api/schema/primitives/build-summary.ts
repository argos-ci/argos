import { invariant } from "@argos/util/invariant";
import { truncate } from "@argos/util/string";
import { pick } from "lodash-es";
import { z } from "zod";

import { getBaseBuild } from "@/build/base-build";
import { getBuildCommitSha } from "@/build/commit";
import { getBuildPullRequests } from "@/build/pull-requests";
import {
  findIdenticalBuild,
  getChangeGroups,
  getMetadataChanges,
  MAX_DIFFS_PER_GROUP,
} from "@/build/summary";
import type { Build, Project } from "@/database/models";
import { getChangesDetails, MAX_MOVES } from "@/screenshot-diff/change-details";
import { MAX_REGIONS } from "@/screenshot-diff/mask-regions";
import { MAX_TEXT_DIFF_LINES } from "@/screenshot-diff/text-diff";

import { BuildGitReferenceSchema, BuildSchema, serializeBuild } from "./build";
import { BuildReviewSchema, serializeBuildReviews } from "./buildReview";
import { GitCommitShaSchema } from "./git";
import { getMetricsPeriodStartDate } from "./metrics";
import { PageInfoSchema, PageParamsSchema } from "./pagination";
import { serializeSnapshotDiffs, SnapshotDiffSchema } from "./snapshot-diff";

export const BuildSummaryParamsSchema = PageParamsSchema.extend({
  perPage: z
    .string()
    .optional()
    .transform((value) =>
      z.coerce.number().min(1).max(50).default(20).parse(value),
    )
    .meta({
      description: "Number of groups per page (max 50)",
    }),
});

/** Past this, a URL is mostly parameters that don't tell which page it is. */
const MAX_PAGE_URL_LENGTH = 200;

const RectSchema = z.object({
  x: z.int(),
  y: z.int(),
  width: z.int(),
  height: z.int(),
});

const BuildSummaryPullRequestSchema = z
  .object({
    number: z.int().meta({
      description: "Number of the pull request, or of the GitLab merge request",
    }),
    title: z.string().nullable().meta({
      description: "Null when Argos does not know it, as on GitLab",
    }),
    url: z.url().nullable().meta({
      description: "Null when the project has no repository linked",
    }),
  })
  .meta({
    description: "Pull request a build is for",
    id: "BuildSummaryPullRequest",
  });

const BuildSummaryDiffSchema = z
  .object({
    id: z.string().meta({
      description: "Identifier of the snapshot diff, as in the list of diffs",
    }),
    name: z.string().meta({ description: "Name of the snapshot" }),
    pageUrl: z
      .string()
      .nullable()
      .meta({
        description: `URL of the page that was captured, cut after ${MAX_PAGE_URL_LENGTH} characters`,
      }),
    viewport: z.object({ width: z.int(), height: z.int() }).nullable().meta({
      description: "Viewport the page was captured in",
    }),
    score: SnapshotDiffSchema.shape.score,
    testId: z.string().nullable().meta({
      description: "Identifier of the snapshot test",
    }),
    flakiness: z.number().nullable().meta({
      description:
        "Flakiness score of the snapshot test over the last 7 days, between 0 (stable) and 1. Argos flags a snapshot test as flaky from `0.35`.",
    }),
    changeId: z.string().nullable().meta({
      description:
        "Identifier of the change, to ignore it when it is flaky. Null for an added or a removed snapshot, and for a text file.",
    }),
    occurrences: z.number().nullable().meta({
      description:
        "Number of auto-approved builds that saw this change over the last 7 days. A high count is a strong flakiness signal.",
    }),
    regions: z
      .array(RectSchema)
      .optional()
      .meta({
        description: `Where the image changed, in pixels of the screenshot: at most ${MAX_REGIONS} rectangles that together hold every changed pixel, except content that only moved. Absent when there is no image to compare.`,
      }),
    moves: z
      .array(RectSchema.extend({ dx: z.int(), dy: z.int() }))
      .optional()
      .meta({
        description: `Content that moved without changing: where it is now, and by how many pixels it moved. At most ${MAX_MOVES}, the largest first. Absent when nothing moved.`,
      }),
    textDiff: z
      .string()
      .optional()
      .meta({
        description: `Unified diff of the text file or, for a screenshot, of the ARIA snapshot attached to it, which names the elements that changed. Cut after ${MAX_TEXT_DIFF_LINES} lines. Absent when no text changed, or when nearly all of it did.`,
      }),
  })
  .meta({
    description: "Snapshot diff that needs a review",
    id: "BuildSummaryDiff",
  });

const BuildSummaryGroupSchema = z
  .object({
    group: z.string().nullable().meta({
      description:
        "Grouping key, as in the list of diffs. Null for a change that looks like no other.",
    }),
    status: SnapshotDiffSchema.shape.status,
    count: z.int().meta({
      description: "Number of diffs in the group",
    }),
    example: z
      .object({
        baseUrl: z.url().nullable().meta({
          description: "URL of the baseline snapshot",
        }),
        headUrl: z.url().nullable().meta({
          description: "URL of the snapshot of the build",
        }),
        diffUrl: z.url().nullable().meta({
          description: "URL of the diff image",
        }),
      })
      .meta({ description: "Files of the first diff of the group" }),
    diffs: z.array(BuildSummaryDiffSchema).meta({
      description: `The first ${MAX_DIFFS_PER_GROUP} diffs of the group`,
    }),
  })
  .meta({
    description: "Changes that look alike",
    id: "BuildSummaryGroup",
  });

const buildShape = BuildSchema.shape;

export const BuildSummarySchema = z
  .object({
    number: buildShape.number,
    url: buildShape.url,
    name: buildShape.name,
    type: buildShape.type,
    subset: buildShape.subset,
    status: buildShape.status,
    conclusion: buildShape.conclusion,
    stats: buildShape.stats,
    head: buildShape.head,
    base: BuildGitReferenceSchema.extend({
      build: z
        .object({ number: buildShape.number, url: buildShape.url })
        .nullable()
        .meta({
          description:
            "The build the snapshots were compared to. Null when the baseline was put together from several builds.",
        }),
    })
      .nullable()
      .meta({ description: "The baseline of the build" }),
    pullRequests: z.array(BuildSummaryPullRequestSchema).meta({
      description:
        "The pull request the build is for: one at most, several for a merge queue group, none for a branch",
    }),
    identicalBuild: z
      .object({
        number: buildShape.number,
        url: buildShape.url,
        sha: GitCommitShaSchema,
        status: buildShape.status,
        reviews: z
          .array(
            BuildReviewSchema.pick({
              state: true,
              user: true,
              agent: true,
              date: true,
            }),
          )
          .meta({
            description:
              "The reviews submitted on it and not dismissed, oldest first",
          }),
      })
      .nullable()
      .meta({
        description:
          "An earlier build of the same branch with exactly the same changes, down to the images. The latest one that was accepted or rejected, or else the latest one.",
      }),
    metadataChanges: z
      .array(
        z.object({
          field: z.string().meta({
            description: "Path in the metadata of a snapshot",
            example: "browser.version",
          }),
          base: z.string().nullable(),
          head: z.string().nullable(),
          count: z.int().meta({
            description: "Number of changed snapshots it applies to",
          }),
        }),
      )
      .meta({
        description:
          "What differs in how the changed snapshots and their baselines were captured: SDK, browser, automation library, viewport, color scheme, media type and locale. Empty when nothing does.",
      }),
    groups: z.array(BuildSummaryGroupSchema).meta({
      description:
        "The changes that need a review, those that look alike together. Empty until the comparison is done.",
    }),
    pageInfo: PageInfoSchema.meta({
      description: "Page information of the groups",
    }),
  })
  .meta({
    description: "What changed in a build, and where to look for the reason",
    id: "BuildSummary",
  });

type BuildSummary = z.infer<typeof BuildSummarySchema>;

async function serializeGroups(
  { groups, diffs }: Awaited<ReturnType<typeof getChangeGroups>>,
  { build, project }: { build: Build; project: Project },
): Promise<BuildSummary["groups"]> {
  const [snapshotDiffs, detailsById] = await Promise.all([
    serializeSnapshotDiffs(diffs, {
      project,
      metricsFrom: getMetricsPeriodStartDate("LAST_7_DAYS"),
    }),
    getChangesDetails(build.id, diffs),
  ]);
  const snapshotDiffsById = new Map(
    snapshotDiffs.map((diff) => [diff.id, diff]),
  );

  return groups.map(({ group, count, diffIds }) => {
    const groupDiffs = diffIds.map((id) => {
      const diff = snapshotDiffsById.get(id);
      invariant(diff, "A diff listed in a group was not loaded");
      return diff;
    });
    const example = groupDiffs[0];
    invariant(example, "Group without a diff");
    return {
      group,
      status: example.status,
      count,
      example: {
        baseUrl: example.base?.url ?? null,
        headUrl: example.head?.url ?? null,
        diffUrl: example.url,
      },
      diffs: groupDiffs.map((diff) => {
        const metadata = (diff.head ?? diff.base)?.metadata;
        return {
          id: diff.id,
          name: diff.name,
          pageUrl: metadata?.url
            ? truncate(metadata.url, MAX_PAGE_URL_LENGTH)
            : null,
          viewport: metadata?.viewport ?? null,
          score: diff.score,
          testId: diff.test?.id ?? null,
          flakiness: diff.test?.metrics.flakiness ?? null,
          changeId: diff.change?.id ?? null,
          occurrences: diff.change?.occurrences ?? null,
          ...detailsById.get(diff.id),
        };
      }),
    };
  });
}

async function serializeIdenticalBuild(
  build: Build,
): Promise<BuildSummary["identicalBuild"]> {
  const identical = await findIdenticalBuild(build);
  if (!identical) {
    return null;
  }
  const { number, compareScreenshotBucket } = identical.build;
  const [url, reviews] = await Promise.all([
    identical.build.getUrl(),
    serializeBuildReviews(identical.reviews),
  ]);
  return {
    number,
    url,
    sha: getBuildCommitSha(identical.build, compareScreenshotBucket),
    status: identical.status,
    reviews: reviews.map((review) =>
      pick(review, ["state", "user", "agent", "date"]),
    ),
  };
}

/**
 * Serialize what a review of the build needs into one compact response: the
 * full metadata of its snapshots would take most of it.
 */
export async function serializeBuildSummary(
  { build, project }: { build: Build; project: Project },
  { page, perPage }: z.infer<typeof BuildSummaryParamsSchema>,
): Promise<BuildSummary> {
  const [
    serializedBuild,
    baseBuild,
    pullRequests,
    identicalBuild,
    metadataChanges,
    { groups, total },
  ] = await Promise.all([
    serializeBuild(build),
    getBaseBuild(build),
    getBuildPullRequests(build, project),
    serializeIdenticalBuild(build),
    getMetadataChanges(build),
    getChangeGroups(build, { page, perPage }).then(async (changes) => ({
      groups: await serializeGroups(changes, { build, project }),
      total: changes.total,
    })),
  ]);

  return {
    ...pick(serializedBuild, [
      "number",
      "url",
      "name",
      "type",
      "subset",
      "status",
      "conclusion",
      "stats",
      "head",
    ]),
    base: serializedBuild.base && {
      ...serializedBuild.base,
      build: baseBuild && {
        number: baseBuild.number,
        url: await baseBuild.getUrl(),
      },
    },
    pullRequests,
    identicalBuild,
    metadataChanges,
    groups,
    pageInfo: { total, page, perPage },
  };
}
