import { assertNever } from "@argos/util/assertNever";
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
  EMBED_COLOR,
  EMBED_LIMITS,
  escapeDiscordText,
  link,
  truncate,
  type DiscordEmbed,
  type DiscordEmbedField,
} from "@/discord/embed";

import { type AutomationMessage } from "../../types/events";
import { getRegressionSummary } from "../regression";
import {
  getSummaryCounts,
  getSummaryPeriod,
  SUMMARY_TEST_DISCLAIMER,
  SUMMARY_TITLE,
  type SummaryMessageArgs,
} from "../summary";

const TEST_DISCLAIMER =
  "This notification is a test message. It uses the latest build of your project and ignores any configured conditions. This is for preview purposes only.";

/**
 * Budget for a label before it is escaped and wrapped in a link.
 *
 * Escaping can double a string and the href adds a hundred characters or so, so
 * this stays comfortably under the 1024-character field-value limit. Only PR
 * titles get anywhere near it, and Discord rejects the *whole* message when a
 * limit is exceeded — a verbose PR title must not take the notification down.
 */
const MAX_LABEL_LENGTH = 200;

function buildReviewText(props: {
  buildReview: BuildReview;
  reviewerAccount: Account | null;
}): string {
  const { buildReview, reviewerAccount } = props;
  const { emoji, text } = getBuildReviewLabelParts(
    buildReview.state,
    escapeDiscordText(reviewerAccount?.displayName ?? "Unknown"),
  );
  return `${emoji} ${text}`;
}

/**
 * Build the embed fields describing the build.
 *
 * The short ones are inline so Discord lays them out on a single row; the PR
 * and a commit with its title are not, because a title is long enough to be
 * unreadable in a third of the embed width. That puts each on a row of its
 * own, below.
 */
function detailsFields(props: {
  build: Build;
  project: Project;
  compareScreenshotBucket: ScreenshotBucket;
  commit: BuildCommit;
  pullRequest: GithubPullRequest | OriginPullRequest | null;
}): DiscordEmbedField[] {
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

  return [
    statsMessage
      ? {
          name: "Screenshots",
          value: escapeDiscordText(truncate(statsMessage, MAX_LABEL_LENGTH)),
          inline: true,
        }
      : null,
    branch
      ? {
          name: "Branch",
          value: branchUrl
            ? link(truncate(branch, MAX_LABEL_LENGTH), branchUrl)
            : escapeDiscordText(truncate(branch, MAX_LABEL_LENGTH)),
          inline: true,
        }
      : null,
    commit.authorName
      ? {
          name: "Author",
          value: escapeDiscordText(commit.authorName),
          inline: true,
        }
      : null,
    {
      name: "Commit",
      value: `${
        commitUrl
          ? link(commitShort, commitUrl)
          : escapeDiscordText(commitShort)
      }${commit.title ? ` ${escapeDiscordText(commit.title)}` : ""}`,
      inline: !commit.title,
    },
    pullRequest
      ? {
          name: "PR",
          value: (() => {
            const label = truncate(
              `#${pullRequest.number}${
                pullRequest.title ? ` ${pullRequest.title}` : ""
              }`,
              MAX_LABEL_LENGTH,
            );
            return pullRequestUrl
              ? link(label, pullRequestUrl)
              : escapeDiscordText(label);
          })(),
        }
      : null,
  ].filter((field) => field !== null);
}

/**
 * Build the Discord embed for a given automation message.
 *
 * Mirrors the Slack message built in `sendSlackMessage/message.ts` and the
 * Adaptive Card built in `sendMsTeamsMessage/card.ts` so all three integrations
 * stay consistent. The mapping differs where Discord has a native equivalent:
 * the build link is the embed's own `url` rather than a Markdown link, the
 * project sits in the author line, and the test disclaimer goes in the footer —
 * Discord's subtle slot, and the only one it renders small.
 */
export async function buildDiscordEmbed(args: {
  message: AutomationMessage;
  isTestMessage: boolean;
}): Promise<DiscordEmbed> {
  const { message, isTestMessage } = args;
  if (message.event === "schedule") {
    return buildDiscordSummaryEmbed({ ...message.payload, isTestMessage });
  }
  const { build, compareScreenshotBucket } = message.payload;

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

  const description = await (async () => {
    switch (message.event) {
      case "build.completed": {
        invariant(buildStatus, "build status not found");
        return getBuildLabel(build.type, buildStatus);
      }
      case "build.reviewed": {
        const richBuildReview = await message.payload.buildReview
          .$clone()
          .$fetchGraph("user.account");
        return buildReviewText({
          buildReview: message.payload.buildReview,
          reviewerAccount: richBuildReview.user?.account ?? null,
        });
      }
      case "test.regressed": {
        const { testName, testUrl, reason } = await getRegressionSummary(
          message.payload,
        );
        return `🔁 Test ${link(testName, testUrl)} regressed\n${escapeDiscordText(reason)}`;
      }
      default:
        assertNever(message);
    }
  })();

  const title = `Build #${build.number}${
    build.name !== "default" ? ` (${build.name})` : ""
  }`;

  const fields = detailsFields({
    build,
    project: richBuild.project,
    compareScreenshotBucket,
    commit,
    pullRequest: richBuild.pullRequest ?? richBuild.originPullRequest ?? null,
  });

  return {
    // Titles, author names and footers render as plain text, so they carry the
    // raw value — escaping would surface literal backslashes.
    title: truncate(title, EMBED_LIMITS.title),
    url: buildUrl,
    color: EMBED_COLOR,
    author: {
      name: truncate(
        `Project: ${richBuild.project.name}`,
        EMBED_LIMITS.authorName,
      ),
    },
    description: truncate(description, EMBED_LIMITS.description),
    fields,
    ...(isTestMessage ? { footer: { text: TEST_DISCLAIMER } } : {}),
  };
}

async function buildDiscordSummaryEmbed(
  args: SummaryMessageArgs,
): Promise<DiscordEmbed> {
  const { project, summary, isTestMessage } = args;
  return {
    title: SUMMARY_TITLE,
    url: await project.getUrl(),
    color: EMBED_COLOR,
    author: {
      name: truncate(`Project: ${project.name}`, EMBED_LIMITS.authorName),
    },
    description: getSummaryPeriod(summary),
    fields: getSummaryCounts(summary).map(({ label, value }) => ({
      name: label,
      value: String(value),
      inline: true,
    })),
    ...(isTestMessage ? { footer: { text: SUMMARY_TEST_DISCLAIMER } } : {}),
  };
}
