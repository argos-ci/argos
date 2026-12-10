import { invariant } from "@argos/util/invariant";

import { getBuildLabel, getBuildReviewLabelParts } from "@/build/label";
import {
  getBranchUrl,
  getCommitUrl,
  getPullRequestUrl,
} from "@/build/repository-url";
import { getStatsMessage } from "@/build/stats";
import { getBuildCommit, type BuildCommit } from "@/commit/read";
import {
  Build,
  type Account,
  type BuildReview,
  type GithubPullRequest,
  type OriginPullRequest,
  type Project,
  type ScreenshotBucket,
} from "@/database/models";
import {
  escapeMsTeamsText,
  link,
  type AdaptiveCard,
  type AdaptiveCardElement,
} from "@/msteams/card";

import { type AutomationMessage } from "../../types/events";
import { getRegressionSummary } from "../regression";
import {
  getSummaryCounts,
  getSummaryPeriod,
  SUMMARY_TEST_DISCLAIMER,
  SUMMARY_TITLE,
  type SummaryMessageArgs,
} from "../summary";

function testDisclaimerBlock(
  text = "This notification is a test message. It uses the latest build of your project and ignores any configured conditions. This is for preview purposes only.",
): AdaptiveCardElement {
  return {
    type: "TextBlock",
    text,
    wrap: true,
    size: "small",
    isSubtle: true,
  };
}

function titleBlock(props: {
  title: string;
  url: string;
}): AdaptiveCardElement {
  return {
    type: "TextBlock",
    text: link(props.title, props.url),
    wrap: true,
    size: "medium",
    weight: "bolder",
  };
}

function projectBlock(props: { project: Project }): AdaptiveCardElement {
  const { project } = props;
  return {
    type: "TextBlock",
    text: `Project: **${escapeMsTeamsText(project.name)}**`,
    wrap: true,
    size: "small",
    isSubtle: true,
    spacing: "none",
  };
}

function statusBlock(props: { text: string }): AdaptiveCardElement {
  return {
    type: "TextBlock",
    text: props.text,
    wrap: true,
    spacing: "medium",
  };
}

function buildReviewText(props: {
  buildReview: BuildReview;
  reviewerAccount: Account | null;
}): string {
  const { buildReview, reviewerAccount } = props;
  const { emoji, text } = getBuildReviewLabelParts(
    buildReview.state,
    escapeMsTeamsText(reviewerAccount?.displayName ?? "Unknown"),
  );
  return `${emoji} ${text}`;
}

function detailsBlock(props: {
  build: Build;
  project: Project;
  compareScreenshotBucket: ScreenshotBucket;
  commit: BuildCommit;
  pullRequest: GithubPullRequest | OriginPullRequest | null;
}): AdaptiveCardElement {
  const { build, commit, compareScreenshotBucket, project, pullRequest } =
    props;
  const commitShort = commit.sha.substring(0, 7);
  const statsMessage = build.stats
    ? getStatsMessage(build.stats, { isSubsetBuild: build.subset })
    : null;
  const branch = compareScreenshotBucket.branch;
  const pullRequestUrl = pullRequest
    ? getPullRequestUrl(project, pullRequest)
    : null;
  const branchUrl = branch ? getBranchUrl(project, branch) : null;
  const commitUrl = getCommitUrl(project, commit.sha);

  const facts = [
    statsMessage
      ? { title: "Screenshots", value: escapeMsTeamsText(statsMessage) }
      : null,
    pullRequest
      ? {
          title: "PR",
          value: (() => {
            const label = `#${pullRequest.number}${
              pullRequest.title ? ` ${pullRequest.title}` : ""
            }`;
            return pullRequestUrl
              ? link(label, pullRequestUrl)
              : escapeMsTeamsText(label);
          })(),
        }
      : null,
    {
      title: "Commit",
      value: `${
        commitUrl
          ? link(commitShort, commitUrl)
          : escapeMsTeamsText(commitShort)
      }${commit.title ? ` ${escapeMsTeamsText(commit.title)}` : ""}`,
    },
    branch
      ? {
          title: "Branch",
          value: branchUrl
            ? link(branch, branchUrl)
            : escapeMsTeamsText(branch),
        }
      : null,
    commit.authorName
      ? { title: "Author", value: escapeMsTeamsText(commit.authorName) }
      : null,
  ].filter((fact) => fact !== null);

  return { type: "FactSet", facts, separator: true };
}

/**
 * Build the Adaptive Card for a given automation message.
 *
 * Mirrors the Slack message built in `sendSlackMessage/message.ts` so both
 * integrations stay consistent.
 */
export async function buildMsTeamsCard(args: {
  message: AutomationMessage;
  isTestMessage: boolean;
}): Promise<AdaptiveCard> {
  const { message, isTestMessage } = args;
  if (message.event === "schedule") {
    return buildMsTeamsSummaryCard({ ...message.payload, isTestMessage });
  }
  const { build, compareScreenshotBucket } = message.payload;

  const body: AdaptiveCardElement[] = [];

  if (isTestMessage) {
    body.push(testDisclaimerBlock());
  }

  const [buildUrl, commit, richBuild, [buildStatus]] = await Promise.all([
    build.getUrl(),
    getBuildCommit({ build, compareScreenshotBucket }),
    build.$clone().$fetchGraph(`
    [
      project.[
        githubRepository.[
          githubAccount
        ]
        gitlabProject
        originRepository
      ],
      pullRequest.[
        githubRepository.[
          githubAccount
        ]
      ]
      originPullRequest
    ]
  `),
    message.event === "build.completed"
      ? Build.getAggregatedBuildStatuses([build])
      : [null],
  ]);

  body.push(
    titleBlock({
      title: `Build #${build.number}${build.name !== "default" ? ` (${build.name})` : ""}`,
      url: buildUrl,
    }),
  );
  body.push(projectBlock({ project: richBuild.project }));

  if (message.event === "build.completed") {
    invariant(buildStatus, "build status not found");
    body.push(statusBlock({ text: getBuildLabel(build.type, buildStatus) }));
  } else if (message.event === "build.reviewed") {
    const richBuildReview = await message.payload.buildReview
      .$clone()
      .$fetchGraph("user.account");
    body.push(
      statusBlock({
        text: buildReviewText({
          buildReview: message.payload.buildReview,
          reviewerAccount: richBuildReview.user?.account ?? null,
        }),
      }),
    );
  } else if (message.event === "test.regressed") {
    const { testName, testUrl, reason } = await getRegressionSummary(
      message.payload,
    );
    body.push(
      statusBlock({
        text: `🔁 Test ${link(testName, testUrl)} regressed\n\n${escapeMsTeamsText(reason)}`,
      }),
    );
  }

  body.push(
    detailsBlock({
      build,
      project: richBuild.project,
      compareScreenshotBucket,
      commit,
      pullRequest: richBuild.pullRequest ?? richBuild.originPullRequest ?? null,
    }),
  );

  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body,
    actions: [{ type: "Action.OpenUrl", title: "View build", url: buildUrl }],
  };
}

async function buildMsTeamsSummaryCard(
  args: SummaryMessageArgs,
): Promise<AdaptiveCard> {
  const { project, summary, isTestMessage } = args;
  const projectUrl = await project.getUrl();
  const body: AdaptiveCardElement[] = [];
  if (isTestMessage) {
    body.push(testDisclaimerBlock(SUMMARY_TEST_DISCLAIMER));
  }
  body.push(
    titleBlock({ title: SUMMARY_TITLE, url: projectUrl }),
    projectBlock({ project }),
    statusBlock({ text: escapeMsTeamsText(getSummaryPeriod(summary)) }),
    {
      type: "FactSet",
      facts: getSummaryCounts(summary).map(({ label, value }) => ({
        title: label,
        value: String(value),
      })),
    },
  );
  return {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body,
    actions: [
      { type: "Action.OpenUrl", title: "View builds", url: projectUrl },
    ],
  };
}
