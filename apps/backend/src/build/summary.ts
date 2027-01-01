import { invariant } from "@argos/util/invariant";
import { raw } from "objection";

import { Build, BuildReview, ScreenshotDiff } from "@/database/models";
import {
  sortScreenshotDiffsForBuild,
  whereScreenshotDiffNeedsReview,
} from "@/database/services/screenshot-diffs";

import { queryPreviousBuildsWithChanges } from "./lineage";

/** Diffs listed per group: they look alike, a few say where they show up. */
export const MAX_DIFFS_PER_GROUP = 10;

/** Earlier builds compared with a build, the latest ones first. */
const MAX_IDENTICAL_BUILD_CANDIDATES = 10;

const MAX_METADATA_CHANGES = 20;

/** The metadata that describes how a snapshot was captured, not what it is. */
const CAPTURE_METADATA_FIELDS = [
  "sdk.name",
  "sdk.version",
  "browser.name",
  "browser.version",
  "automationLibrary.name",
  "automationLibrary.version",
  "viewport.width",
  "viewport.height",
  "colorScheme",
  "mediaType",
  "locale",
];

/**
 * The changes of builds that need a review. Snapshots attached to a changed
 * screenshot are left out, as they are from the stats and the conclusion: the
 * details of the screenshot's own change hold them.
 */
function queryChanges(buildIds: string[], build: Pick<Build, "subset">) {
  return whereScreenshotDiffNeedsReview(
    ScreenshotDiff.query()
      .leftJoinRelated("[baseScreenshot, compareScreenshot]")
      .whereIn("screenshot_diffs.buildId", buildIds)
      .whereNull("compareScreenshot.parentName"),
    build,
  );
}

/**
 * A page of a build's changes, those that look alike together, in the order of
 * the build page. Each group lists its first diffs only, `count` counts all.
 */
export async function getChangeGroups(
  build: Build,
  { page, perPage }: { page: number; perPage: number },
) {
  // Compared in part, a build would pass for one with few changes.
  if (!build.conclusion) {
    return { groups: [], diffs: [], total: 0 };
  }
  const changes = await sortScreenshotDiffsForBuild(
    queryChanges([build.id], build),
  ).select("screenshot_diffs.id", "screenshot_diffs.group");
  const allGroups = [
    ...Map.groupBy(changes, ({ id, group }) => group ?? id).values(),
  ];
  const groups = allGroups
    .slice((page - 1) * perPage, page * perPage)
    .map((groupChanges) => ({
      // Null for a change that looks like no other.
      group: groupChanges[0]?.group ?? null,
      count: groupChanges.length,
      diffIds: groupChanges
        .slice(0, MAX_DIFFS_PER_GROUP)
        .map((change) => change.id),
    }));
  const diffs = await ScreenshotDiff.query()
    .findByIds(groups.flatMap((group) => group.diffIds))
    .withGraphFetched(
      "[baseScreenshot.file, compareScreenshot.file, file, test]",
    );
  return { groups, diffs, total: allGroups.length };
}

type MetadataChange = {
  field: string;
  base: string | null;
  head: string | null;
  count: number;
};

/**
 * What differs in how the changed snapshots of a build and their baselines were
 * captured: a new browser or SDK can explain changes the code doesn't.
 */
export async function getMetadataChanges(
  build: Build,
): Promise<MetadataChange[]> {
  if (!build.conclusion) {
    return [];
  }
  const base = `"baseScreenshot".metadata #>> string_to_array(field.name, '.')`;
  const head = `"compareScreenshot".metadata #>> string_to_array(field.name, '.')`;
  return queryChanges([build.id], build)
    .joinRaw("cross join unnest(?::text[]) as field(name)", [
      CAPTURE_METADATA_FIELDS,
    ])
    .whereNotNull("baseScreenshot.metadata")
    .whereNotNull("compareScreenshot.metadata")
    .whereRaw(`${base} is distinct from ${head}`)
    .select(
      raw("field.name as field"),
      raw(`${base} as base`),
      raw(`${head} as head`),
      raw("count(*)::int as count"),
    )
    .groupByRaw("1, 2, 3")
    .orderByRaw("4 desc, 1, 2, 3")
    .limit(MAX_METADATA_CHANGES)
    .castTo<MetadataChange[]>();
}

/**
 * Hash of the changes of builds: the same for two builds that change the same
 * snapshots, from the same files to the same files.
 */
async function getChangesHashes(
  builds: Build[],
  build: Pick<Build, "subset">,
): Promise<Map<string, string>> {
  const change = `concat("screenshot_diffs"."testId", '|', "baseScreenshot"."s3Id", '|', "compareScreenshot"."s3Id")`;
  const rows = await queryChanges(
    builds.map(({ id }) => id),
    build,
  )
    .select(
      "screenshot_diffs.buildId",
      raw(`md5(string_agg(${change}, ',' order by ${change})) as hash`),
    )
    .groupBy("screenshot_diffs.buildId")
    .castTo<{ buildId: string; hash: string }[]>();
  return new Map(rows.map(({ buildId, hash }) => [buildId, hash]));
}

/**
 * The earlier build of the same branch and pull request that found exactly the
 * same changes, with the reviews it got: the latest one someone accepted or
 * rejected, or else the latest one.
 */
export async function findIdenticalBuild(build: Build) {
  const stats = build.getStats();
  if (build.conclusion !== "changes-detected" || !stats) {
    return null;
  }
  const { compareScreenshotBucket } = await build
    .$clone()
    .$fetchGraph("compareScreenshotBucket");
  const { changed, added, removed } = stats;
  const candidates = await queryPreviousBuildsWithChanges({
    build,
    compareBucket: compareScreenshotBucket,
  })
    .select("builds.*")
    .withGraphFetched("compareScreenshotBucket")
    .where("builds.name", build.name)
    .where("builds.subset", build.subset)
    // Cheap to check, and enough to rule out nearly every other build.
    .whereRaw("builds.stats @> ?::jsonb", [
      JSON.stringify({
        changed,
        added,
        ...(build.subset ? {} : { removed }),
      }),
    ])
    .orderBy("builds.createdAt", "desc")
    .orderBy("builds.id", "desc")
    .limit(MAX_IDENTICAL_BUILD_CANDIDATES);
  if (candidates.length === 0) {
    return null;
  }

  const hashes = await getChangesHashes([build, ...candidates], build);
  const hash = hashes.get(build.id);
  // Two builds whose diffs are gone have nothing in common.
  if (!hash) {
    return null;
  }
  const identicalBuilds = candidates.filter(
    (candidate) => hashes.get(candidate.id) === hash,
  );
  const statuses = await Build.getAggregatedBuildStatuses(identicalBuilds);
  const reviewedIndex = statuses.findIndex(
    (status) => status === "accepted" || status === "rejected",
  );
  const index = Math.max(reviewedIndex, 0);
  const identicalBuild = identicalBuilds[index];
  if (!identicalBuild) {
    return null;
  }
  const status = statuses[index];
  invariant(status, "Status should be fetched for all builds");

  const reviews = await BuildReview.query()
    .where("buildId", identicalBuild.id)
    .whereNot("state", "pending")
    .whereNull("dismissedAt")
    .orderBy("createdAt", "asc");
  return { build: identicalBuild, status, reviews };
}
