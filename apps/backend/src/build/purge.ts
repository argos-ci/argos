import { checkIsNonNullable } from "@argos/util/checkIsNonNullable";
import type { TransactionOrKnex } from "objection";

import config from "@/config";
import { transaction } from "@/database";
import {
  AutomationActionRun,
  AutomationRun,
  Build,
  BuildNotification,
  BuildReview,
  BuildShard,
  File,
  Screenshot,
  ScreenshotDiff,
  ScreenshotDiffReview,
} from "@/database/models";
import { deleteObjects } from "@/storage/delete-objects";
import { getS3Client } from "@/storage/s3";
import { drain, forEachChunk } from "@/util/batch";

/** Rows deleted per transaction, so none holds its locks for long. */
const BATCH_SIZE = 1000;

/**
 * Builds or buckets a batch takes diffs or screenshots from. Few, since each
 * batch walks again through the rows the ones before it deleted.
 */
const PARENT_CHUNK_SIZE = 100;

/**
 * Delete the diffs of builds, with their files nothing else references, until
 * `deadline`. Returns whether all are gone.
 */
export async function deleteBuildDiffs(
  buildIds: string[],
  deadline: number,
): Promise<boolean> {
  return forEachChunk(deadline, buildIds, PARENT_CHUNK_SIZE, (ids) =>
    drain(deadline, () => deleteScreenshotDiffBatch(ids)),
  );
}

/**
 * Delete the screenshots of buckets, with their files nothing else
 * references, until `deadline`. Returns whether all are gone. The buckets stay:
 * their counts are the usage the account was billed for.
 *
 * No diff left may compare these screenshots.
 */
export async function deleteBucketScreenshots(
  bucketIds: string[],
  deadline: number,
): Promise<boolean> {
  return forEachChunk(deadline, bucketIds, PARENT_CHUNK_SIZE, (ids) =>
    drain(deadline, () => deleteScreenshotBatch(ids)),
  );
}

/**
 * Delete builds whose diffs are gone, with their reviews, shards,
 * notifications and automation runs, until `deadline`. Returns whether all are
 * gone.
 */
export async function deleteBuilds(
  buildIds: string[],
  deadline: number,
): Promise<boolean> {
  return forEachChunk(deadline, buildIds, BATCH_SIZE, deleteBuildBatch);
}

async function deleteBuildBatch(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    const runs = () =>
      AutomationRun.query(trx)
        .whereIn("buildId", ids)
        .orWhereIn(
          "buildReviewId",
          BuildReview.query(trx).select("id").whereIn("buildId", ids),
        );
    await AutomationActionRun.query(trx)
      .whereIn("automationRunId", runs().select("id"))
      .delete();
    await runs().delete();
    await BuildNotification.query(trx).whereIn("buildId", ids).delete();
    // A screenshot outlives the build that uploaded it while a later build
    // still compares against it.
    await trx("screenshots")
      .whereIn(
        "buildShardId",
        trx("build_shards").select("id").whereIn("buildId", ids),
      )
      .update({ buildShardId: null });
    await BuildShard.query(trx).whereIn("buildId", ids).delete();
    await BuildReview.query(trx).whereIn("buildId", ids).delete();
    await Build.query(trx).whereIn("id", ids).delete();
  });
}

async function deleteScreenshotDiffBatch(buildIds: string[]): Promise<boolean> {
  const { done, objectKeys } = await transaction(async (trx) => {
    const diffs = await ScreenshotDiff.query(trx)
      .select("id", "fileId")
      .whereIn("buildId", buildIds)
      .limit(BATCH_SIZE);
    const ids = diffs.map((diff) => diff.id);
    await ScreenshotDiffReview.query(trx)
      .whereIn("screenshotDiffId", ids)
      .delete();
    await ScreenshotDiff.query(trx).whereIn("id", ids).delete();
    return {
      done: diffs.length < BATCH_SIZE,
      objectKeys: await deleteUnreferencedFiles({
        fileIds: diffs.map((diff) => diff.fileId),
        trx,
      }),
    };
  });
  await deleteScreenshotObjects(objectKeys);
  return done;
}

async function deleteScreenshotBatch(bucketIds: string[]): Promise<boolean> {
  const { done, objectKeys } = await transaction(async (trx) => {
    const screenshots = await Screenshot.query(trx)
      .select("id", "fileId", "playwrightTraceFileId", "s3Id")
      .whereIn("screenshotBucketId", bucketIds)
      .limit(BATCH_SIZE);
    await Screenshot.query(trx)
      .whereIn(
        "id",
        screenshots.map((screenshot) => screenshot.id),
      )
      .delete();
    return {
      done: screenshots.length < BATCH_SIZE,
      objectKeys: await deleteUnreferencedFiles({
        fileIds: screenshots.flatMap((screenshot) => [
          screenshot.fileId,
          screenshot.playwrightTraceFileId,
        ]),
        legacyKeys: screenshots
          .filter((screenshot) => screenshot.fileId === null)
          .map((screenshot) => screenshot.s3Id),
        trx,
      }),
    };
  });
  await deleteScreenshotObjects(objectKeys);
  return done;
}

/**
 * Delete the `files` rows nothing references any more, among the files of
 * the screenshots and diffs this transaction deleted, and return the keys of
 * the objects to delete once it commits.
 *
 * Keys are content hashes shared by every project, so a file goes only when
 * no screenshot or diff of any project uses it. An upload of the same bytes
 * racing this delete either lands first, and the file is kept, or fails on
 * the foreign key and is retried by its client.
 *
 * `legacyKeys` are the keys of screenshots stored before files were recorded,
 * which only name their object through `s3Id`.
 */
async function deleteUnreferencedFiles(args: {
  fileIds: (string | null)[];
  legacyKeys?: string[];
  trx: TransactionOrKnex;
}): Promise<string[]> {
  const fileIds = [...new Set(args.fileIds.filter(checkIsNonNullable))];
  const legacyKeys = [...new Set(args.legacyKeys)];
  if (fileIds.length === 0 && legacyKeys.length === 0) {
    return [];
  }

  const deleted = await File.query(args.trx)
    .delete()
    .where((query) => query.whereIn("id", fileIds).orWhereIn("key", legacyKeys))
    .whereNotExists(
      Screenshot.query(args.trx)
        .select(1)
        .whereColumn("screenshots.fileId", "files.id"),
    )
    .whereNotExists(
      Screenshot.query(args.trx)
        .select(1)
        .whereColumn("screenshots.playwrightTraceFileId", "files.id"),
    )
    .whereNotExists(
      ScreenshotDiff.query(args.trx)
        .select(1)
        .whereColumn("screenshot_diffs.fileId", "files.id"),
    )
    .whereNotExists(
      Screenshot.query(args.trx)
        .select(1)
        .whereColumn("screenshots.s3Id", "files.key"),
    )
    .returning("key");

  const legacy =
    legacyKeys.length > 0
      ? await args.trx.raw<{ rows: { key: string }[] }>(
          `SELECT k AS key FROM unnest(?::text[]) AS k
          WHERE NOT EXISTS (SELECT 1 FROM files WHERE files.key = k)
            AND NOT EXISTS (SELECT 1 FROM screenshots WHERE screenshots."s3Id" = k)`,
          [legacyKeys],
        )
      : { rows: [] };

  return [
    ...new Set([
      ...deleted.map((file) => file.key),
      ...legacy.rows.map((row) => row.key),
    ]),
  ];
}

/**
 * Delete objects from the screenshots bucket, after the rows naming them are
 * gone. A failure leaves the objects behind, unreferenced: paid for, never
 * served. The other order could leave a row whose object is gone, and every
 * later upload of those bytes would skip the upload and serve nothing.
 */
async function deleteScreenshotObjects(keys: string[]): Promise<void> {
  const [error] = await deleteObjects({
    s3: getS3Client(),
    Bucket: config.get("s3.screenshotsBucket"),
    keys,
  });
  if (error) {
    throw new Error(
      `Failed to delete ${error.Key} from the screenshots bucket: ${error.Code}`,
    );
  }
}
