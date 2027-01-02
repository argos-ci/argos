import { addHours } from "@argos/util/date";
import type { WithGraphModel } from "objection";

import {
  deleteBucketScreenshots,
  deleteBuildDiffs,
  deleteBuilds,
} from "@/build/purge";
import { knex, transaction } from "@/database";
import {
  Account,
  AuditTrail,
  AutomationActionRun,
  AutomationRule,
  AutomationRun,
  Commit,
  IgnoredChange,
  Project,
  ProjectUser,
  ScreenshotBucket,
  Subscription,
  Team,
  Test,
} from "@/database/models";
import { deleteDeployments } from "@/deployment/purge";
import parentLogger from "@/logger";
import { deleteDeletedMediaObjects, deleteMediaRows } from "@/media/object";
import { deletePublicFile } from "@/storage/public-files";
import { deleteTestCases, deleteTestRuns } from "@/test-report/purge";
import { forEachChunk } from "@/util/batch";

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

/** A test run takes an execution per test of each shard with it. */
const TEST_RUN_BATCH_SIZE = 10;

/**
 * Purge deleted projects, then delete the accounts left without any.
 *
 * A deleted project loses its builds, screenshots, diffs, tests, comments,
 * media, deployments and test reports, with the files nothing else
 * references, in storage too. While its account lives, the project row stays with its screenshot
 * buckets, emptied of branches and commits, its audit trail, its test result
 * usage and its billable test runs, emptied of suites: they hold the usage the
 * account was billed for. A deleted account loses those too.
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
        deleteBuildDiffs(
          await projectRows("builds")
            .whereExists(
              knex("screenshot_diffs")
                .select(1)
                .where("screenshot_diffs.buildId", knex.ref("builds.id")),
            )
            .pluck("id"),
          deadline,
        ),
      async () =>
        deleteBucketScreenshots(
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
          deadline,
        ),
      async () =>
        deleteBuilds(await projectRows("builds").pluck("id"), deadline),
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
      async () =>
        deleteDeployments(
          await projectRows("deployments").pluck("id"),
          deadline,
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("test_runs").pluck("id"),
          TEST_RUN_BATCH_SIZE,
          (ids) => deleteTestRuns(projectId, ids),
        ),
      async () =>
        forEachChunk(
          deadline,
          await projectRows("test_cases").pluck("id"),
          TEST_BATCH_SIZE,
          deleteTestCases,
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
    await transaction(async (trx) => {
      await AuditTrail.query(trx).where("projectId", projectId).delete();
      // Takes the rows that cascade from it: events, test result usage,
      // billable test runs, and token and webhook links.
      await Project.query(trx).deleteById(projectId);
    });
  } else {
    const bucketIds = await projectRows("screenshot_buckets")
      .whereNotNull("commit")
      .pluck("id");
    if (!(await forEachChunk(deadline, bucketIds, BATCH_SIZE, clearBuckets))) {
      return false;
    }
    const billableTestRunIds = await projectRows("billable_test_run_usage")
      .whereNotNull("suite")
      .pluck("testRunId");
    if (
      !(await forEachChunk(
        deadline,
        billableTestRunIds,
        BATCH_SIZE,
        clearBillableTestRuns,
      ))
    ) {
      return false;
    }
    await Project.query()
      .findById(projectId)
      .patch({ purgedAt: new Date().toISOString() });
  }

  logger.info({ projectId, accountDeleted }, "Deleted project purged");
  return true;
}

async function deleteAutomationRuns(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    await AutomationActionRun.query(trx)
      .whereIn("automationRunId", ids)
      .delete();
    await AutomationRun.query(trx).whereIn("id", ids).delete();
  });
}

/** Test audit trails go with their test, the project's stay. */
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
  });
}

async function deleteBuckets(ids: string[]): Promise<void> {
  await ScreenshotBucket.query().whereIn("id", ids).delete();
}

/**
 * Keep a bucket's counts and dates, and drop the branch, commit and build name
 * the customer chose.
 */
async function clearBuckets(ids: string[]): Promise<void> {
  await ScreenshotBucket.query()
    .whereIn("id", ids)
    .patch({ branch: null, commit: null, name: null });
}

/** Keep the billed time of test runs, and drop the suite the customer named. */
async function clearBillableTestRuns(testRunIds: string[]): Promise<void> {
  await knex("billable_test_run_usage")
    .whereIn("testRunId", testRunIds)
    .update({ suite: null });
}

/**
 * Delete the rows of deleted accounts whose projects are all purged. A user
 * account keeps its `users` row: reviews and comments still name it.
 */
async function deleteEmptyAccounts(deletedBefore: string): Promise<void> {
  const accounts = await Account.query()
    .select("id", "teamId", "avatarKey")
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
        // Its projects took theirs, so what is left is about the team itself.
        await AuditTrail.query(trx).where("accountId", account.id).delete();
        await Account.query(trx).deleteById(account.id);
        if (account.teamId) {
          await Team.query(trx).deleteById(account.teamId);
        }
      });
      // Deleting the account cleared it, unless a job set one since.
      if (account.avatarKey) {
        await deletePublicFile(account.avatarKey);
      }
      logger.info({ accountId: account.id }, "Deleted account purged");
    } catch (error) {
      logger.error(
        { error, accountId: account.id },
        "Failed to purge a deleted account",
      );
    }
  }
}
