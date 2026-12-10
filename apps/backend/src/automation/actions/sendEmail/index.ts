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
import {
  getAutomationEmailSubscriptionUrl,
  getConfirmedEmailSubscriptions,
} from "@/database/services/automation-email-subscription";
import { sendEmailTemplate } from "@/email/send-email-template";
import { UnretryableError } from "@/job-core";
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
    case "test.regressed":
      throw new UnretryableError(
        "An email was sent on Test Regressed, which saving its rule refuses",
      );
    default:
      assertNever(message);
  }
}

/**
 * Email a summary of the build to the recipients who are still members of the
 * project, and to the other addresses that confirmed they want it. Members
 * turn these emails off in their notification settings, the other addresses
 * from a link in each email.
 */
async function sendBuildEmail(args: {
  message: AutomationMessage;
  payload: Payload;
  /** Null for a test, which a rule being edited sends. */
  automationRuleName: string | null;
  /** Spares an address a second email when the job is retried. */
  idempotencyKey?: string;
}): Promise<void> {
  const { message, payload, automationRuleName, idempotencyKey } = args;
  const { build, compareScreenshotBucket } = message.payload;
  const richBuild = await build
    .$clone()
    .$fetchGraph(
      "[project.[account, githubRepository.githubAccount, gitlabProject, originRepository], pullRequest, originPullRequest]",
    );
  const { project } = richBuild;

  const [recipients, subscriptions] = await Promise.all([
    resolveProjectMemberUserIds({ project, accountIds: payload.userIds }),
    getConfirmedEmailSubscriptions({ project, emails: payload.emails }),
  ]);
  if (recipients.length === 0 && subscriptions.length === 0) {
    throw new AutomationActionFailureError(
      "None of the recipients can get this email: they left the project, or haven't confirmed their address. Choose other recipients.",
    );
  }

  const [headline, buildUrl, commit, isPublic] = await Promise.all([
    getHeadline(message),
    richBuild.getUrl(),
    getBuildCommit({ build, compareScreenshotBucket }),
    project.$checkIsPublic(),
  ]);
  const { branch } = compareScreenshotBucket;
  const pullRequest = richBuild.pullRequest ?? richBuild.originPullRequest;

  const data = {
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
  };
  // Before the members: a retry after a failure here would notify them again,
  // while these sends are deduplicated by their key.
  await Promise.all(
    subscriptions.map((subscription) =>
      sendEmailTemplate({
        template: "automation_email",
        to: [subscription.email],
        data: {
          ...data,
          buildUrl: isPublic ? buildUrl : null,
          unsubscribeUrl: getAutomationEmailSubscriptionUrl(subscription),
        },
        idempotencyKey:
          idempotencyKey && `${idempotencyKey}:${subscription.id}`,
      }),
    ),
  );
  if (recipients.length > 0) {
    await sendNotification({ type: "automation_email", data, recipients });
  }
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
      idempotencyKey: `automation-email:${input.ctx.automationActionRun.id}`,
    });
  },
  test: async (input) => {
    await sendBuildEmail({ ...input, automationRuleName: null });
  },
});
