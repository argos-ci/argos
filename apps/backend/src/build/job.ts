import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";

import { pushBuildNotification } from "@/build-notification";
import { Build, Project, ScreenshotDiff } from "@/database/models";
import { claimOverageAlert } from "@/database/services/overage-alert";
import {
  checkHasSpendLimit,
  getSpendLimitAlertData,
  getSpendLimitThreshold,
} from "@/database/services/spend-limit";
import { githubPullRequestJob } from "@/github-pull-request/job";
import { GITLAB_PROJECT_SYNC_INTERVAL, syncGitlabProject } from "@/gitlab";
import { createModelJob, UnretryableError } from "@/job-core";
import logger from "@/logger";
import { sendNotification } from "@/notification";
import { originPullRequestJob } from "@/origin-pull-request/job";
import { job as screenshotDiffJob } from "@/screenshot-diff";
import { syncStripeBillingPeriod, updateStripeUsage } from "@/stripe";
import { redisLock } from "@/util/redis";

import { concludeBuild } from "./concludeBuild";
import { createBuildDiffs } from "./createBuildDiffs";
import { inferDeployment } from "./inferDeployment";

/**
 * Pushes the diffs to the screenshot-diff job queue.
 * If there are no diffs to proceed, it pushes a notification.
 */
async function pushDiffs(input: {
  build: Build;
  screenshotDiffs: ScreenshotDiff[];
}) {
  const toProcessedDiffIds = input.screenshotDiffs
    .filter(({ jobStatus }) => jobStatus !== "complete")
    .map(({ id }) => id);

  if (toProcessedDiffIds.length > 0) {
    await screenshotDiffJob.push(...toProcessedDiffIds);
    return;
  }

  await concludeBuild({ build: input.build });
}

/**
 * Update the usage in Stripe, then send the spend alert that became due: a
 * spend limit threshold when a limit is set, an overage alert otherwise.
 */
async function updateUsage(project: Project) {
  const { account } = project;
  invariant(account, "No account found", UnretryableError);
  const manager = account.$getSubscriptionManager();
  const isUsageBased = await manager.checkIsUsageBasedPlan();

  if (!isUsageBased) {
    return;
  }

  return redisLock.acquire(["updateUsage", account.id], async () => {
    const stripeSubscription = await syncStripeBillingPeriod(account);

    const [screenshots, includedScreenshots, spendLimitThreshold] =
      await Promise.all([
        manager.getCurrentPeriodScreenshots(),
        manager.getIncludedScreenshots(),
        getSpendLimitThreshold({ account, comparePreviousUsage: true }),
      ]);

    if (stripeSubscription) {
      await updateStripeUsage({
        account,
        stripeSubscription,
        screenshots,
        includedScreenshots,
      });
    }

    if (spendLimitThreshold !== null && checkHasSpendLimit(account)) {
      await sendNotification({
        type: "spend_limit",
        data: await getSpendLimitAlertData({
          account,
          threshold: spendLimitThreshold,
        }),
        recipients: await account.$getUserIdsWithPermission("billing"),
      });
    }

    // A claim is not undone by a failed run, so it comes after the Stripe
    // update, the step that can fail and get retried.
    const overageAlert = await claimOverageAlert(account);
    if (overageAlert !== null) {
      await sendNotification({
        type: "overage_alert",
        data: {
          accountName: account.name,
          accountSlug: account.slug,
          ...overageAlert,
        },
        recipients: await account.$getUserIdsWithPermission("billing"),
      });
    }
  });
}

/**
 * Sync GitLab project if needed.
 */
async function syncStaleGitlabProject(project: Project) {
  if (!project.gitlabProjectId) {
    return;
  }
  invariant(project.gitlabProject, "no gitlabProject found", UnretryableError);

  if (
    new Date(project.gitlabProject.updatedAt).getTime() >
    Date.now() - GITLAB_PROJECT_SYNC_INTERVAL
  ) {
    return;
  }

  invariant(project.account, "no account found", UnretryableError);

  await syncGitlabProject(project.gitlabProject, project.account, {
    mode: "headless",
  });
}

export async function performBuild(build: Build) {
  // Ensure that the pull request has been processed
  // to be sure we get the base branch name.
  if (build.githubPullRequestId) {
    await githubPullRequestJob.run(build.githubPullRequestId, {
      logger: logger.child({ module: "perform-build" }),
    });
  }
  if (build.originPullRequestId) {
    await originPullRequestJob.run(build.originPullRequestId, {
      logger: logger.child({ module: "perform-build" }),
    });
  }

  const [project] = await Promise.all([
    // Not deleted: a build whose project went away mid-run must not push usage
    // to Stripe or sync a GitLab status for it. `throwIfNotFound` raises the
    // same error the missing `builds` row used to raise under the hard delete,
    // which the job treats as unretryable.
    Project.queryNotDeleted()
      .findById(build.projectId)
      .withGraphFetched("[gitlabProject, account]")
      .throwIfNotFound(),
    pushBuildNotification({ buildId: build.id, type: "progress" }),
    createBuildDiffs(build).then(async (screenshotDiffs) => {
      await pushDiffs({ build, screenshotDiffs });
    }),
  ]);

  await Promise.all([
    updateUsage(project),
    syncStaleGitlabProject(project),
    // Retrying the build for it would redo everything else.
    inferDeployment({ build, project }).catch((error) => {
      Sentry.captureException(error);
    }),
  ]);
}

export const job = createModelJob("build", Build, performBuild, {
  // A build stays pending while its shards upload, and is only pushed once
  // finalized.
  queuedAtColumn: "finalizedAt",
});
