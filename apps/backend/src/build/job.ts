import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";

import { updateAccountUsage } from "@/account/update-usage";
import { pushBuildNotification } from "@/build-notification";
import { Build, Project, ScreenshotDiff } from "@/database/models";
import { githubPullRequestJob } from "@/github-pull-request/job";
import { GITLAB_PROJECT_SYNC_INTERVAL, syncGitlabProject } from "@/gitlab";
import { createModelJob, UnretryableError } from "@/job-core";
import logger from "@/logger";
import { originPullRequestJob } from "@/origin-pull-request/job";
import { job as screenshotDiffJob } from "@/screenshot-diff";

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
    updateAccountUsage(project.account),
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
