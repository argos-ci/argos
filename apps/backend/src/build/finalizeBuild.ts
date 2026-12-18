import { BuildMetadata } from "@argos/schemas/build-metadata";
import { invariant } from "@argos/util/invariant";
import { TransactionOrKnex } from "objection";

import { raw, transaction } from "@/database";
import { Build, BuildShard, Screenshot } from "@/database/models";
import {
  ARGOS_STORYBOOK_SDK_NAME,
  ATTACHED_ARIA_SNAPSHOT_EXTENSION,
  ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION,
  EMPTY_FILE_KEY,
  STORYBOOK_AUTOMATION_LIBRARIES,
} from "@/util/argos-sdk";

/**
 * Check if the bucket is valid from the metadata.
 */
function checkIsBucketValidFromMetadata(metadata: BuildMetadata | null) {
  return !metadata?.testReport || metadata.testReport.status === "passed";
}

/**
 * Aggregate metadata from multiple shards.
 */
function aggregateMetadata(allMetatada: (BuildMetadata | null)[]) {
  return allMetatada.reduce<BuildMetadata | null>((acc, item) => {
    if (!item?.testReport) {
      return acc;
    }

    if (!acc) {
      return item;
    }

    const status =
      acc.testReport?.status !== "failed" && item.testReport.status === "passed"
        ? "passed"
        : "failed";

    const startTime = (() => {
      const accStartTime = acc.testReport?.stats?.startTime;
      const itemStartTime = item.testReport?.stats?.startTime;
      if (!accStartTime) {
        return itemStartTime;
      }
      if (!itemStartTime) {
        return accStartTime;
      }
      return new Date(itemStartTime) < new Date(accStartTime)
        ? itemStartTime
        : accStartTime;
    })();

    const duration = (() => {
      const accDuration = acc.testReport?.stats?.duration;
      const itemDuration = item.testReport?.stats?.duration;
      if (accDuration == null) {
        return itemDuration;
      }
      if (itemDuration == null) {
        return accDuration;
      }
      return itemDuration + accDuration;
    })();

    return {
      testReport: {
        status,
        stats: {
          startTime,
          duration,
        },
      },
    };
  }, null);
}

/**
 * Count the billed screenshots of a bucket, split between all of them and the
 * Storybook ones: the SQL counterpart of `checkIsStorybookScreenshot`, leaving
 * out what `checkIsAttachedAriaSnapshot` matches.
 *
 * Both numbers come out of a single aggregate on purpose. Counting them with
 * two queries gives them two `READ COMMITTED` snapshots, so a screenshot
 * inserted in between — another shard of the same build, a retried upload
 * racing a manual finalization — is seen by the second query only. The bucket
 * then stores more Storybook screenshots than screenshots, and the neutral
 * count derived from them (`screenshotCount - storybookScreenshotCount`) goes
 * negative.
 *
 * The bucket is new to the planner's statistics, which take it for an average
 * one: joined to its parents, it gets nested loops through the screenshots of
 * that name in every build. So the parents are looked up in a hash of the
 * bucket's names, built once, and `case` keeps the `files` lookup to ARIA
 * snapshots (`and` goes on past a null `parentName`).
 */
async function countBucketScreenshots(params: {
  screenshotBucketId: string;
  trx: TransactionOrKnex | undefined;
}): Promise<{ all: number; storybook: number }> {
  const { screenshotBucketId, trx } = params;
  const result = await Screenshot.query(trx)
    .where("screenshotBucketId", screenshotBucketId)
    .whereRaw(
      `(
        case
          when screenshots."parentName" like ?
            and screenshots.name = left(screenshots."parentName", ?) || ?
          then screenshots."parentName" in (
              select parent.name
              from screenshots parent
              where parent."screenshotBucketId" = ?
            )
            and (
              select files."contentType" not like 'image/%' or files.key = ?
              from files
              where files.id = screenshots."fileId"
            )
        end
      ) is not true`,
      [
        `%${ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION}`,
        -ATTACHED_ARIA_SNAPSHOT_PARENT_EXTENSION.length,
        ATTACHED_ARIA_SNAPSHOT_EXTENSION,
        screenshotBucketId,
        EMPTY_FILE_KEY,
      ],
    )
    .select(
      raw(`count(*)::int as "all"`),
      raw(
        `count(*) filter (
          where metadata->'sdk'->>'name' = ?
            or metadata->'automationLibrary'->>'name' = any(?::text[])
        )::int as "storybook"`,
        [ARGOS_STORYBOOK_SDK_NAME, STORYBOOK_AUTOMATION_LIBRARIES],
      ),
    )
    .first()
    .castTo<{ all: number; storybook: number } | undefined>();

  // An aggregate without `group by` always yields exactly one row.
  invariant(result, "Screenshot count not found");

  return result;
}

/**
 * Finalize a build.
 * - Count the number of screenshots in the compare bucket.
 * - Check if the build is considered valid.
 * - Update the compare bucket with the screenshot count and validity.
 */
export async function finalizeBuild(input: {
  /**
   * Build to finalize.
   */
  build: Build;
  /**
   * Explicit build metadata, used for builds that are not split into shards
   * (single builds and chunked single builds). When provided (even as `null`),
   * shard metadata aggregation is skipped. When omitted, metadata is aggregated
   * from the build shards.
   */
  metadata?: BuildMetadata | null;
  /**
   * Pre-computed screenshot counts. When omitted, the counts are computed from
   * the database. Chunked single builds omit this so the counts reflect the
   * screenshots inserted across every chunk.
   */
  screenshotCount?: { all: number; storybook: number };
  /**
   * Transaction object for database operations.
   */
  trx?: TransactionOrKnex;
}) {
  const { trx, build, screenshotCount } = input;
  const hasExplicitMetadata = input.metadata !== undefined;
  const [counts, shards] = await Promise.all([
    screenshotCount ??
      countBucketScreenshots({
        screenshotBucketId: build.compareScreenshotBucketId,
        trx,
      }),
    hasExplicitMetadata
      ? []
      : BuildShard.query(trx).select("metadata").where("buildId", build.id),
  ]);

  const finalizedAt = new Date().toISOString();
  const buildData: Partial<Pick<Build, "metadata" | "finalizedAt">> = {
    finalizedAt,
  };

  if (hasExplicitMetadata) {
    buildData.metadata = input.metadata ?? null;
  } else if (shards.length > 0) {
    buildData.metadata = aggregateMetadata(
      shards.map((shard) => shard.metadata),
    );
  }

  const valid = checkIsBucketValidFromMetadata(
    buildData.metadata ?? build.metadata,
  );

  await transaction(trx, async (trx) => {
    await Promise.all([
      build.$clone().$query(trx).patch(buildData),
      build.$relatedQuery("compareScreenshotBucket", trx).patch({
        complete: true,
        completedAt: finalizedAt,
        screenshotCount: counts.all,
        storybookScreenshotCount: counts.storybook,
        valid,
      }),
    ]);
  });
}
