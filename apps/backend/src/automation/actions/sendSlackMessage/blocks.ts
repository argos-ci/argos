import type { BuildAggregatedStatus } from "@argos/schemas/build-status";

import { getBuildLabel, getBuildReviewLabelParts } from "@/build/label";
import {
  getBranchUrl,
  getCommitUrl,
  getPullRequestUrl,
} from "@/build/repository-url";
import { getStatsMessage } from "@/build/stats";
import type { BuildCommit } from "@/commit/read";
import {
  Build,
  type Account,
  type BuildReview,
  type GithubPullRequest,
  type OriginPullRequest,
  type Project,
  type ScreenshotBucket,
} from "@/database/models";
import type { SlackMessageBlock } from "@/slack/channel";
import { escapeSlackText } from "@/slack/message";

import { TEST_DISCLAIMER } from "../summary";

export function testDisclaimerBlock(text = TEST_DISCLAIMER): SlackMessageBlock {
  return { type: "context", elements: [{ type: "plain_text", text }] };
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

/** "Approved by Jane", with the reviewer's name escaped: they choose it. */
export function getReviewLabelParts(props: {
  buildReview: BuildReview;
  reviewerAccount: Account | null;
}) {
  const { buildReview, reviewerAccount } = props;
  return getBuildReviewLabelParts(
    buildReview.state,
    escapeSlackText(reviewerAccount?.displayName ?? "Unknown"),
  );
}

export function buildReviewBlock(props: {
  emoji: string;
  text: string;
}): SlackMessageBlock {
  return {
    type: "section",
    text: { type: "mrkdwn", text: `${props.emoji} ${props.text}` },
  };
}

export function testRegressedBlock(props: {
  testName: string;
  testUrl: string;
  reason: string;
}): SlackMessageBlock {
  const { testName, testUrl, reason } = props;
  return {
    type: "section",
    text: {
      type: "mrkdwn",
      text: `🔁 Test <${testUrl}|${escapeSlackText(testName)}> regressed\n${escapeSlackText(reason)}`,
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
  const pullRequestUrl =
    (pullRequest && getPullRequestUrl(project, pullRequest)) ?? undefined;
  const branchUrl = branch ? getBranchUrl(project, branch) : null;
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
