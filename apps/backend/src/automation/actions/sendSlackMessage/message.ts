import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

import { getBuildCommit } from "@/commit/read";
import { Build } from "@/database/models";
import { type SlackMessageBlock } from "@/slack/channel";
import { escapeSlackText } from "@/slack/message";

import { type AutomationMessage } from "../../types/events";
import { getRegressionSummary } from "../regression";
import {
  getSummaryCounts,
  getSummaryPeriod,
  SUMMARY_TEST_DISCLAIMER,
  SUMMARY_TITLE,
  type SummaryMessageArgs,
} from "../summary";
import {
  buildReviewBlock,
  getReviewLabelParts,
  contextBlock,
  detailsBlock,
  labelBlock,
  projectBlock,
  testDisclaimerBlock,
  testRegressedBlock,
} from "./blocks";

/**
 * Get the Slack message for a given automation message.
 * Returns the blocks and text for the Slack message.
 */
export async function buildSlackMessage(args: {
  message: AutomationMessage;
  isTestMessage: boolean;
}): Promise<{ blocks: SlackMessageBlock[]; text: string }> {
  const { message, isTestMessage } = args;
  if (message.event === "schedule") {
    return buildSlackSummaryMessage({ ...message.payload, isTestMessage });
  }
  const { build, compareScreenshotBucket } = message.payload;

  const blocks: SlackMessageBlock[] = [];

  if (isTestMessage) {
    blocks.push(testDisclaimerBlock());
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

  blocks.push(contextBlock({ build, buildUrl }));
  blocks.push(projectBlock({ project: richBuild.project }));

  const text = await (async () => {
    switch (message.event) {
      case "build.completed": {
        invariant(buildStatus, "build status not found");
        blocks.push(labelBlock({ build, buildStatus }));
        return `Build #${build.number} completed`;
      }
      case "build.reviewed": {
        const { buildReview } = message.payload;
        const { user } = await buildReview.$clone().$fetchGraph("user.account");
        const label = getReviewLabelParts({
          buildReview,
          reviewerAccount: user?.account ?? null,
        });
        blocks.push(buildReviewBlock(label));
        return `Build #${build.number}: ${label.text}`;
      }
      case "test.regressed": {
        blocks.push(
          testRegressedBlock(await getRegressionSummary(message.payload)),
        );
        return `Test ${escapeSlackText(message.payload.test.name)} regressed`;
      }
      default:
        assertNever(message);
    }
  })();

  blocks.push({ type: "divider" });
  blocks.push(
    detailsBlock({
      build,
      project: richBuild.project,
      compareScreenshotBucket,
      commit,
      pullRequest: richBuild.pullRequest ?? richBuild.originPullRequest ?? null,
    }),
  );

  return { blocks, text };
}

async function buildSlackSummaryMessage(
  args: SummaryMessageArgs,
): Promise<{ blocks: SlackMessageBlock[]; text: string }> {
  const { project, summary, isTestMessage } = args;
  const projectUrl = await project.getUrl();
  const blocks: SlackMessageBlock[] = [];
  if (isTestMessage) {
    blocks.push(testDisclaimerBlock(SUMMARY_TEST_DISCLAIMER));
  }
  blocks.push(
    {
      type: "section",
      text: { type: "mrkdwn", text: `*<${projectUrl}|${SUMMARY_TITLE}>*` },
    },
    projectBlock({ project }),
    {
      type: "context",
      elements: [{ type: "plain_text", text: getSummaryPeriod(summary) }],
    },
    { type: "divider" },
    {
      type: "section",
      fields: getSummaryCounts(summary).map(({ label, value }) => ({
        type: "mrkdwn",
        text: `*${label}*\n${value}`,
      })),
    },
  );
  return {
    blocks,
    text: `${SUMMARY_TITLE} of ${escapeSlackText(project.name)}`,
  };
}
