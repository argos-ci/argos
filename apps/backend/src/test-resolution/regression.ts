import * as Sentry from "@sentry/node";
import type { WithGraphModel } from "objection";

import { gitProviders } from "@/build/strategy/strategies/ci/base";
import { knex, transaction } from "@/database";
import {
  AuditTrail,
  Build,
  getTestUrl,
  ScreenshotDiff,
  Test,
  TestResolution,
} from "@/database/models";
import { getTestSubscribedUserIds } from "@/database/services/test-notification-subscription";
import { createJob, UnretryableError } from "@/job-core";
import logger from "@/logger";
import { sendNotification } from "@/notification";
import { getProjectNotificationRecipients } from "@/project/members";
import { getArgosBotUserId } from "@/util/argos-bot";

type RegressionBuild = WithGraphModel<
  Build,
  "[compareScreenshotBucket, project.account]"
>;

/**
 * The resolved tests of the build's project on which the build captured a
 * recurring change: a diff whose fingerprint reference builds already saw. A
 * change seen once is what an intentional UI change looks like on the main
 * branch, so it does not count.
 */
async function getRecurringChangeResolutions(
  build: Build,
): Promise<TestResolution[]> {
  // Most projects never resolve a test: one index probe and they are done.
  const anyResolved = await TestResolution.query()
    .select("id")
    .where({ projectId: build.projectId, status: "resolved" })
    .first();
  if (!anyResolved) {
    return [];
  }

  // Three lookups rather than one statement: joined, the planner walks the
  // build's diffs once per resolved test.
  const changes = await ScreenshotDiff.query()
    .select("testId", "fingerprint")
    .where("buildId", build.id)
    .whereNotNull("testId")
    // Set along with `fileId`, which has an index of its own the planner
    // otherwise intersects with: every diff with a file, in every project.
    .whereNotNull("fingerprint");
  const changedTestIds = [
    ...new Set(changes.flatMap((change) => change.testId ?? [])),
  ];
  if (changedTestIds.length === 0) {
    return [];
  }

  const resolutions = await TestResolution.query()
    .whereIn("testId", changedTestIds)
    .where("status", "resolved");
  if (resolutions.length === 0) {
    return [];
  }

  const resolvedTestIds = new Set(
    resolutions.map((resolution) => resolution.testId),
  );
  const resolvedChanges = changes.flatMap((change) =>
    change.testId && change.fingerprint && resolvedTestIds.has(change.testId)
      ? [[change.testId, change.fingerprint]]
      : [],
  );
  const recurring = await knex<{
    testId: string;
    fingerprint: string;
    value: number;
  }>("test_stats_fingerprints")
    .select("testId")
    .whereIn(["testId", "fingerprint"], resolvedChanges)
    .groupBy("testId", "fingerprint")
    .havingRaw("sum(value) >= 2");
  const recurringTestIds = new Set(recurring.map((row) => row.testId));
  return resolutions.filter((resolution) =>
    recurringTestIds.has(resolution.testId),
  );
}

/**
 * Whether the build ran on `commit` or on one of its descendants: the fix is
 * in. Without a way to tell (no provider, the GitHub light app, a commit the
 * provider does not know), the answer is no, so a build never raises a false
 * alarm.
 */
async function checkBuildContainsCommit(
  build: RegressionBuild,
  commit: string,
): Promise<boolean> {
  const head = build.compareScreenshotBucket.commit;
  if (head === commit || build.parentCommits?.includes(commit)) {
    return true;
  }
  const { project } = build;
  const gitProvider = gitProviders.find((provider) => provider.detect(project));
  if (!gitProvider) {
    return false;
  }
  try {
    const ctx = await gitProvider.getContext(project);
    if (!ctx) {
      return false;
    }
    const mergeBase = await gitProvider.getMergeBaseCommitSha({
      project,
      ctx,
      base: commit,
      head,
      build,
    });
    return mergeBase === commit;
  } catch (error) {
    // A repository Argos can no longer reach won't answer on a retry either.
    // Anything else (a provider outage) retries the job.
    if (error instanceof UnretryableError) {
      return false;
    }
    throw error;
  }
}

/**
 * Mark a resolution as regressed, unless it changed since it was read (resolved
 * again, unresolved, or regressed by a concurrent build).
 */
async function markRegressed(input: {
  resolution: TestResolution;
  build: Build;
}): Promise<boolean> {
  const { resolution, build } = input;
  const now = new Date().toISOString();
  const botUserId = await getArgosBotUserId();
  return transaction(async (trx) => {
    const updated = await TestResolution.query(trx)
      .patch({
        status: "regressed",
        regressedAt: now,
        regressedBuildId: build.id,
      })
      .where({
        id: resolution.id,
        status: "resolved",
        resolvedAt: resolution.resolvedAt,
      });
    if (updated === 0) {
      return false;
    }
    await AuditTrail.query(trx).insert({
      date: now,
      projectId: resolution.projectId,
      testId: resolution.testId,
      userId: botUserId,
      fingerprint: null,
      action: "test.regressed",
      buildId: build.id,
    });
    return true;
  });
}

async function notifyRegression(input: {
  resolution: TestResolution;
  build: RegressionBuild;
}): Promise<void> {
  const { resolution, build } = input;
  const { project } = build;
  const [test, subscribedUserIds] = await Promise.all([
    Test.query().findById(resolution.testId).throwIfNotFound(),
    getTestSubscribedUserIds(resolution.testId),
  ]);
  const recipients = await getProjectNotificationRecipients({
    project,
    userIds: subscribedUserIds,
  });
  if (recipients.length === 0) {
    return;
  }
  await sendNotification({
    type: "test_regressed",
    data: {
      accountSlug: project.account.slug,
      projectName: project.name,
      testName: test.name,
      testUrl: getTestUrl({
        accountSlug: project.account.slug,
        projectName: project.name,
        testId: test.id,
      }),
      buildNumber: build.number,
      buildName: build.name,
      commit: resolution.commit,
      pullRequestNumber: resolution.pullRequestNumber,
    },
    recipients,
  });
}

/**
 * Mark as regressed the resolved tests a reference build caught flaking again,
 * and tell the people following them.
 */
export async function detectTestRegressions(buildId: string): Promise<void> {
  const build = await Build.query()
    .findById(buildId)
    .withGraphFetched("[compareScreenshotBucket, project.account]")
    .throwIfNotFound();
  // Only reference builds feed flakiness: a pull request's changes are what it
  // is meant to change.
  if (build.type !== "reference") {
    return;
  }

  const resolutions = await getRecurringChangeResolutions(build);
  if (resolutions.length === 0) {
    return;
  }

  const containsCommit = new Map<string, Promise<boolean>>();
  for (const resolution of resolutions) {
    const regressed = await (() => {
      if (!resolution.commit) {
        return new Date(build.createdAt) > new Date(resolution.resolvedAt);
      }
      const known = containsCommit.get(resolution.commit);
      if (known) {
        return known;
      }
      const result = checkBuildContainsCommit(build, resolution.commit);
      containsCommit.set(resolution.commit, result);
      return result;
    })();

    if (!regressed) {
      continue;
    }

    if (await markRegressed({ resolution, build })) {
      logger.info(
        { buildId: build.id, testId: resolution.testId },
        "Test regressed",
      );
      await notifyRegression({ resolution, build });
    }
  }
}

export const testRegressionJob = createJob<string>("testRegression", {
  perform: async (buildId) => {
    await Sentry.startSpan(
      {
        name: "detectTestRegressions",
        attributes: { "argos.build.id": buildId },
      },
      () => detectTestRegressions(buildId),
    );
  },
});
