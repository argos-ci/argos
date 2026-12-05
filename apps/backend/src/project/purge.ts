import { checkIsNonNullable } from "@argos/util/checkIsNonNullable";
import { addHours } from "@argos/util/date";
import type { TransactionOrKnex, WithGraphModel } from "objection";

import config from "@/config";
import { knex, transaction } from "@/database";
import {
  Account,
  AuditTrail,
  AutomationActionRun,
  AutomationRule,
  AutomationRun,
  Build,
  BuildNotification,
  BuildReview,
  BuildShard,
  Commit,
  Deployment,
  File,
  IgnoredChange,
  Project,
  ProjectUser,
  Screenshot,
  ScreenshotBucket,
  ScreenshotDiff,
  ScreenshotDiffReview,
  Subscription,
  Team,
  Test,
} from "@/database/models";
import parentLogger from "@/logger";
import { deleteDeletedMediaObjects, deleteMediaRows } from "@/media/object";
import { deleteObjects } from "@/storage/delete-objects";
import { getS3Client } from "@/storage/s3";
import { chunk } from "@/util/chunk";

const logger = parentLogger.child({ module: "project/purge" });

/** How long a deleted project is left alone, so the jobs it started finish. */
const PURGE_DELAY_HOURS = 1;

/**
 * How long a run works: under the cron interval, so the next tick is not
 * skipped, and far under the cron lock's timeout, past which another worker
 * would start alongside it.
 */
const RUN_BUDGET_MS = 8 * 60 * 1000;

/** Rows deleted per transaction, so none holds its locks for long. */
const BATCH_SIZE = 1000;

/** Tests carry a row of stats per day, so fewer go at once. */
const TEST_BATCH_SIZE = 100;

/**
 * Builds or buckets a batch takes diffs or screenshots from. Few, since each
 * batch walks again through the rows the ones before it deleted.
 */
const PARENT_CHUNK_SIZE = 100;

/**
 * Purge deleted projects, then delete the accounts left without any.
 *
 * A deleted project loses its builds, screenshots, diffs, tests, comments and
 * media, with the files nothing else references, in storage too. While its
 * account lives, the project row and its screenshot buckets stay, emptied of
 * branches and commits: they hold the screenshots the account consumed, which
 * its usage and invoices count. A deleted account loses those too.
 *
 * Works in short transactions until its time is up. Every step deletes what is
 * left, so the next run picks up where this one stopped.
 */
export async function purgeDeletedProjects(now: Date): Promise<void> {
  const deadline = Date.now() + RUN_BUDGET_MS;
  const deletedBefore = addHours(now, -PURGE_DELAY_HOURS).toISOString();

  const projects = await Project.query()
    .withGraphJoined("account")
    .where("projects.deletedAt", "<=", deletedBefore)
    .where((query) =>
      query.whereNull("projects.purgedAt").orWhereNotNull("account.deletedAt"),
    )
    .orderBy("projects.deletedAt");

  for (const project of projects) {
    try {
      const done = await purgeProject(project, deadline);
      if (!done) {
        return;
      }
    } catch (error) {
      logger.error(
        { error, projectId: project.id },
        "Failed to purge a deleted project",
      );
    }
  }

  await deleteEmptyAccounts(deletedBefore);
}

async function purgeProject(
  project: WithGraphModel<Project, "account">,
  deadline: number,
): Promise<boolean> {
  const projectId = project.id;
  const accountDeleted = project.account.deletedAt !== null;
  const projectRows = (table: string) =>
    knex(table).where(`${table}.projectId`, projectId);

  if (!project.purgedAt) {
    // Each step deletes rows pointing at what a later one deletes: diffs point
    // at screenshots, screenshots at build shards, all of them at tests. Ids are
    // read once per step: a `LIMIT` query per batch would walk again every row
    // the batches before it deleted.
    const steps = [
      async () =>
        forEachChunk(
          deadline,
          await knex("automation_runs")
            .join(
              "automation_rules",
              "automation_rules.id",
              "automation_runs.automationRuleId",
            )
            .where("automation_rules.projectId", projectId)
            .pluck("automation_runs.id"),
          BATCH_SIZE,
          deleteAutomationRuns,
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("builds")
            .whereExists(
              knex("screenshot_diffs")
                .select(1)
                .where("screenshot_diffs.buildId", knex.ref("builds.id")),
            )
            .pluck("id"),
          PARENT_CHUNK_SIZE,
          (buildIds) =>
            drain(deadline, () => deleteScreenshotDiffBatch(buildIds)),
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("screenshot_buckets")
            .whereExists(
              knex("screenshots")
                .select(1)
                .where(
                  "screenshots.screenshotBucketId",
                  knex.ref("screenshot_buckets.id"),
                ),
            )
            .pluck("id"),
          PARENT_CHUNK_SIZE,
          (bucketIds) =>
            drain(deadline, () => deleteScreenshotBatch(bucketIds)),
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("builds").pluck("id"),
          BATCH_SIZE,
          deleteBuilds,
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("tests").pluck("id"),
          TEST_BATCH_SIZE,
          deleteTests,
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("media").pluck("id"),
          BATCH_SIZE,
          deleteMedia,
        ),
    ];
    for (const step of steps) {
      if (!(await step())) {
        return false;
      }
    }
    await deleteProjectRows(projectId);
  }

  if (accountDeleted) {
    const bucketIds = await projectRows("screenshot_buckets").pluck("id");
    if (!(await forEachChunk(deadline, bucketIds, BATCH_SIZE, deleteBuckets))) {
      return false;
    }
    // Takes the rows that cascade from it: events, and token and webhook
    // links.
    await Project.query().deleteById(projectId);
  } else {
    const bucketIds = await projectRows("screenshot_buckets")
      .where((query) =>
        query
          .whereNot("branch", "")
          .orWhereNot("commit", "")
          .orWhereNot("name", ""),
      )
      .pluck("id");
    if (!(await forEachChunk(deadline, bucketIds, BATCH_SIZE, clearBuckets))) {
      return false;
    }
    await Project.query()
      .findById(projectId)
      .patch({ purgedAt: new Date().toISOString() });
  }

  logger.info({ projectId, accountDeleted }, "Deleted project purged");
  return true;
}

/**
 * Run `batch` on the ids a chunk at a time, until all are done or the run's
 * time is up. A batch returns `false` when the time ran out before it was
 * done. Returns whether all are done.
 */
async function forEachChunk(
  deadline: number,
  ids: string[],
  size: number,
  batch: (ids: string[]) => Promise<boolean | void>,
): Promise<boolean> {
  for (const chunkIds of chunk(ids, size)) {
    if (Date.now() >= deadline || (await batch(chunkIds)) === false) {
      return false;
    }
  }
  return true;
}

/**
 * Run `batch` until it reports nothing is left, or the run's time is up.
 * Returns whether it finished.
 */
async function drain(
  deadline: number,
  batch: () => Promise<boolean>,
): Promise<boolean> {
  while (Date.now() < deadline) {
    if (await batch()) {
      return true;
    }
  }
  return false;
}

async function deleteAutomationRuns(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    await AutomationActionRun.query(trx)
      .whereIn("automationRunId", ids)
      .delete();
    await AutomationRun.query(trx).whereIn("id", ids).delete();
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

/** Once the diffs and screenshots are gone, nothing else points at a build. */
async function deleteBuilds(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    await BuildNotification.query(trx).whereIn("buildId", ids).delete();
    await BuildShard.query(trx).whereIn("buildId", ids).delete();
    await BuildReview.query(trx).whereIn("buildId", ids).delete();
    await Build.query(trx).whereIn("id", ids).delete();
  });
}

async function deleteTests(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    await trx("test_stats_builds").whereIn("testId", ids).delete();
    await trx("test_stats_fingerprints").whereIn("testId", ids).delete();
    await AuditTrail.query(trx).whereIn("testId", ids).delete();
    await IgnoredChange.query(trx).whereIn("testId", ids).delete();
    await Test.query(trx).whereIn("id", ids).delete();
  });
}

async function deleteMedia(ids: string[]): Promise<void> {
  const objects = await transaction((trx) => deleteMediaRows(ids, trx));
  await deleteDeletedMediaObjects(objects);
}

/** The project's remaining rows, a few each. */
async function deleteProjectRows(projectId: string): Promise<void> {
  await transaction(async (trx) => {
    await AutomationRule.query(trx).where("projectId", projectId).delete();
    await ProjectUser.query(trx).where("projectId", projectId).delete();
    await Commit.query(trx).where("projectId", projectId).delete();
    await Deployment.query(trx).where("projectId", projectId).delete();
  });
}

async function deleteBuckets(ids: string[]): Promise<void> {
  await ScreenshotBucket.query().whereIn("id", ids).delete();
}

/**
 * Keep a bucket's counts and dates, and drop the branch, commit and build name
 * the customer chose. Through knex: the model refuses an empty commit.
 */
async function clearBuckets(ids: string[]): Promise<void> {
  await knex("screenshot_buckets")
    .whereIn("id", ids)
    .update({ branch: "", commit: "", name: "" });
}

/**
 * Delete the rows of deleted accounts whose projects are all purged. A user
 * account keeps its `users` row: reviews and comments still name it.
 */
async function deleteEmptyAccounts(deletedBefore: string): Promise<void> {
  const accounts = await Account.query()
    .select("id", "teamId")
    .where("deletedAt", "<=", deletedBefore)
    .whereNotExists(
      Project.query()
        .select(1)
        .whereColumn("projects.accountId", "accounts.id"),
    );

  for (const account of accounts) {
    try {
      await transaction(async (trx) => {
        // A Stripe event for the canceled subscription can write it back.
        await Subscription.query(trx).where("accountId", account.id).delete();
        await Account.query(trx).deleteById(account.id);
        if (account.teamId) {
          await Team.query(trx).deleteById(account.teamId);
        }
      });
      logger.info({ accountId: account.id }, "Deleted account purged");
    } catch (error) {
      logger.error(
        { error, accountId: account.id },
        "Failed to purge a deleted account",
      );
    }
  }
}
