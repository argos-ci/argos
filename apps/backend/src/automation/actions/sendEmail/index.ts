import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import { getBuildLabelParts, getBuildReviewLabelParts } from "@/build/label";
import {
  getBranchUrl,
  getCommitUrl,
  getPullRequestUrl,
} from "@/build/repository-url";
import { getStatsMessage } from "@/build/stats";
import { getBuildCommit } from "@/commit/read";
import { Build, type BuildReview } from "@/database/models";
import { sendNotification } from "@/notification";
import { resolveProjectMemberUserIds } from "@/project/members";

import { AutomationActionFailureError } from "../../automationActionError";
import { defineAutomationAction } from "../../defineAutomationAction";
import { type AutomationMessage } from "../../types/events";
import { getAutomationMessage } from "../message";
import { type Payload } from "./payload";

async function getReviewHeadline(buildReview: BuildReview): Promise<string> {
  const { user } = await buildReview.$clone().$fetchGraph("user.account");
  return getBuildReviewLabelParts(
    buildReview.state,
    user?.account?.displayName ?? "Unknown",
  ).text;
}

/** What happened to the build, as the email's title says it. */
async function getHeadline(message: AutomationMessage): Promise<string> {
  switch (message.event) {
    case "build.completed": {
      const { build } = message.payload;
      const [status] = await Build.getAggregatedBuildStatuses([build]);
      invariant(status, "A completed build has no status");
      return getBuildLabelParts(build.type, status).text;
    }
    case "build.reviewed":
      return getReviewHeadline(message.payload.buildReview);
    default:
      assertNever(message);
  }
}

/**
 * Email a summary of the build to the recipients who are still members of the
 * project. Each can turn these emails off in their notification settings.
 */
async function sendBuildEmail(args: {
  message: AutomationMessage;
  payload: Payload;
  /** Null for a test, which a rule being edited sends. */
  automationRuleName: string | null;
}): Promise<void> {
  const { message, payload, automationRuleName } = args;
  const { build, compareScreenshotBucket } = message.payload;
  const richBuild = await build
    .$clone()
    .$fetchGraph(
      "[project.[account, githubRepository.githubAccount, gitlabProject, originRepository], pullRequest, originPullRequest]",
    );
  const { project } = richBuild;

  const recipients = await resolveProjectMemberUserIds({
    project,
    accountIds: payload.userIds,
  });
  if (recipients.length === 0) {
    throw new AutomationActionFailureError(
      "None of the recipients is a member of the project anymore. Choose other recipients.",
    );
  }

  const [headline, buildUrl, commit] = await Promise.all([
    getHeadline(message),
    richBuild.getUrl(),
    getBuildCommit({ build, compareScreenshotBucket }),
  ]);
  const { branch } = compareScreenshotBucket;
  const pullRequest = richBuild.pullRequest ?? richBuild.originPullRequest;

  await sendNotification({
    type: "automation_email",
    data: {
      accountSlug: project.account.slug,
      projectName: project.name,
      buildNumber: build.number,
      buildName: build.name,
      buildUrl,
      automationRuleName,
      headline,
      note: payload.note,
      stats:
        (build.stats &&
          getStatsMessage(build.stats, { isSubsetBuild: build.subset })) ||
        null,
      branch: branch
        ? { name: branch, url: getBranchUrl(project, branch) }
        : null,
      commit: {
        sha: commit.sha,
        title: commit.title,
        authorName: commit.authorName,
        url: getCommitUrl(project, commit.sha),
      },
      pullRequest: pullRequest
        ? {
            number: pullRequest.number,
            title: pullRequest.title,
            url: getPullRequestUrl(project, pullRequest),
          }
        : null,
    },
    recipients,
  });
}

export const automationAction = defineAutomationAction<Payload>({
  process: async (input) => {
    const message = await getAutomationMessage(input.ctx.automationActionRun);
    // After the message, which loads the run: only the rule is left to query.
    const { automationRun } = await input.ctx.automationActionRun.$fetchGraph(
      "automationRun.automationRule",
      { skipFetched: true },
    );
    await sendBuildEmail({
      message,
      payload: input.payload,
      automationRuleName: automationRun.automationRule.name,
    });
  },
  test: async (input) => {
    await sendBuildEmail({ ...input, automationRuleName: null });
  },
});
