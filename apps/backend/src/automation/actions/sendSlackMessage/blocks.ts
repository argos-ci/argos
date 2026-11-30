import type { BuildAggregatedStatus } from "@argos/schemas/build-status";
import { assertNever } from "@argos/util/assertNever";

import type { BuildCommit } from "@/build/commit";
import { getApprovalEmoji, getBuildLabel } from "@/build/label";
import {
  getCommitUrl,
  getPullRequestUrl,
  getRepositoryUrl,
} from "@/build/repository-url";
import { getStatsMessage } from "@/build/stats";
import {
  Build,
  type Account,
  type BuildReview,
  type GithubPullRequest,
  type OriginPullRequest,
  type Project,
  type ScreenshotBucket,
} from "@/database/models";
import { UnretryableError } from "@/job-core";
import type { SlackMessageBlock } from "@/slack/channel";
import { escapeSlackText } from "@/slack/message";

export function testDisclaimerBlock(): SlackMessageBlock {
  return {
    type: "context",
    elements: [
      {
        type: "plain_text",
        text: "This notification is a test message. It uses the latest build of your project and ignores any configured conditions. This is for preview purposes only.",
      },
    ],
  };
}

export function contextBlock(props: {
  build: Build;
  buildUrl: string;
}): SlackMessageBlock {
  const { build, buildUrl } = props;
  return {
    type: "section",
    text: {
      type: "mrkdwn",
      text: `*<${buildUrl}|${escapeSlackText(`Build #${build.number}${build.name !== "default" ? ` (${build.name})` : ""}`)}>*`,
    },
  };
}

export function projectBlock(props: { project: Project }): SlackMessageBlock {
  const { project } = props;
  return {
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: `Project: *${escapeSlackText(project.name)}*`,
      },
    ],
  };
}

export function labelBlock(props: {
  build: Build;
  buildStatus: BuildAggregatedStatus;
}): SlackMessageBlock {
  const { build, buildStatus } = props;
  const buildLabel = getBuildLabel(build.type, buildStatus);
  return {
    type: "section",
    text: { type: "mrkdwn", text: buildLabel },
  };
}

export function buildReviewBlock(props: {
  buildReview: BuildReview;
  reviewerAccount: Account | null;
}): SlackMessageBlock {
  const { buildReview, reviewerAccount } = props;
  return {
    type: "section",
    text: {
      type: "mrkdwn",
      text: (() => {
        switch (buildReview.state) {
          case "approved":
            return `${getApprovalEmoji("approved")} Approved by ${reviewerAccount?.name ?? "Unknown"}`;
          case "rejected":
            return `${getApprovalEmoji("rejected")} Rejected by ${reviewerAccount?.name ?? "Unknown"}`;
          case "commented":
            return `💬 Commented by ${reviewerAccount?.name ?? "Unknown"}`;
          case "pending":
            throw new UnretryableError(
              `Slack notification not implemented for build review state: ${buildReview.state}`,
            );
          default:
            assertNever(buildReview.state, "Unknown build review state");
        }
      })(),
    },
  };
}

export function detailsBlock(props: {
  build: Build;
  project: Project;
  compareScreenshotBucket: ScreenshotBucket;
  commit: BuildCommit;
  pullRequest: GithubPullRequest | OriginPullRequest | null;
}): SlackMessageBlock {
  const { build, commit, compareScreenshotBucket, project, pullRequest } =
    props;
  const commitShort = commit.sha.substring(0, 7);
  const statsMessage = build.stats
    ? getStatsMessage(build.stats, { isSubsetBuild: build.subset })
    : null;
  const branch = compareScreenshotBucket.branch;
  const repositoryURL = getRepositoryUrl(project);
  const pullRequestUrl =
    (pullRequest && getPullRequestUrl(project, pullRequest)) ?? undefined;
  // Encoded: a branch name may hold `>` or `|`, which would end the link early
  // and let whoever pushes it write their own mrkdwn — a `<!channel>`, a link
  // of their choosing — into the customer's channel as the Argos bot.
  const branchUrl =
    branch && repositoryURL
      ? `${repositoryURL}/tree/${branch.split("/").map(encodeURIComponent).join("/")}`
      : undefined;
  const commitUrl = getCommitUrl(project, commit.sha);

  return {
    type: "section",
    fields: [
      statsMessage
        ? {
            type: "mrkdwn" as const,
            text: `*Screenshots:* ${statsMessage}`,
          }
        : null,
      pullRequestUrl && pullRequest
        ? {
            type: "mrkdwn" as const,
            text: `*PR:* <${pullRequestUrl}|${escapeSlackText(`#${pullRequest.number}${pullRequest.title ? ` ${pullRequest.title}` : ""}`)}>`,
          }
        : null,
      {
        type: "mrkdwn" as const,
        text: `*Commit:* ${commitUrl ? `<${commitUrl}|${escapeSlackText(commitShort)}>` : escapeSlackText(commitShort)}${commit.title ? ` ${escapeSlackText(commit.title)}` : ""}`,
      },
      branch
        ? {
            type: "mrkdwn" as const,
            text: `*Branch:* ${branchUrl ? `<${branchUrl}|${escapeSlackText(branch)}>` : escapeSlackText(branch)}`,
          }
        : null,
      commit.authorName
        ? {
            type: "mrkdwn" as const,
            text: `*Author:* ${escapeSlackText(commit.authorName)}`,
          }
        : null,
    ].filter((e) => e !== null),
  };
}
