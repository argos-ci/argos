import { setTimeout as delay } from "node:timers/promises";
import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it } from "vitest";

import { commitJob } from "@/commit/job";
import {
  Commit,
  type Build,
  type BuildScreenshotBucket,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import logger from "@/logger";

import { buildSlackMessage } from "./message";

/** A regression of a test caught by `build`, on how often it kept changing. */
async function createRegressionPayload(
  build: Build,
  compareScreenshotBucket: BuildScreenshotBucket,
) {
  const test = await factory.Test.create({
    projectId: build.projectId,
    name: "Checkout *pay*",
  });
  const testResolution = await factory.TestResolution.create({
    testId: test.id,
    projectId: build.projectId,
    regressedBuildId: build.id,
    pullRequestNumber: 12,
    pullRequestUrl: "https://github.com/acme/web/pull/12",
  });
  const changeRate = {
    changes: 3,
    builds: 10,
    previousChanges: 1,
    previousBuilds: 20,
  };
  return { build, compareScreenshotBucket, test, testResolution, changeRate };
}

describe("buildSlackMessage", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  describe("event: test.regressed", () => {
    it("names the test and why it regressed", async () => {
      const project = await factory.Project.create();
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
      });
      const build = await factory.Build.create({
        projectId: project.id,
        type: "reference",
        compareScreenshotBucketId: bucket.id,
      });

      const slackMessage = await buildSlackMessage({
        isTestMessage: false,
        message: {
          event: "test.regressed",
          payload: await createRegressionPayload(build, bucket),
        },
      });

      expect(slackMessage.text).toBe("Visual test Checkout *pay* regressed");
      const texts = slackMessage.blocks.flatMap((block) =>
        "text" in block && block.text && typeof block.text !== "string"
          ? [block.text.text]
          : [],
      );
      expect(texts).toContainEqual(
        expect.stringMatching(
          /^🔁 Visual test <http:\/\/localhost:3000\/.+\/tests\/.+\|Checkout \*pay\*> regressed\nIt was resolved by pull request #12, but it keeps changing: 3 of the 10 auto-approved builds since its fix captured a change \(30%\), against 5% before\.$/,
        ),
      );
    });
  });

  describe("event: build.completed", () => {
    it("returns text and blocks", async () => {
      const account = await factory.TeamAccount.create({
        slug: "awesome-team",
      });
      const repo = await factory.GithubRepository.create();
      const project = await factory.Project.create({
        accountId: account.id,
        githubRepositoryId: repo.id,
      });
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        commit: "a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a",
        screenshotCount: 12,
      });
      const pr = await factory.PullRequest.create({
        title: "Fix bug with weird chars <> and |",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        type: "check",
        githubPullRequestId: pr.id,
        compareScreenshotBucketId: bucket.id,
      });

      const slackMessage = await buildSlackMessage({
        isTestMessage: false,
        message: {
          event: "build.completed",
          payload: { build, compareScreenshotBucket: bucket },
        },
      });

      const expectedBlocks = [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*<http://localhost:3000/awesome-team/awesome-project/builds/1|Build #1>*",
          },
        },
        {
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text: "Project: *awesome-project*",
            },
          ],
        },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "✅ No changes detected",
          },
        },
        {
          type: "divider",
        },
        {
          type: "section",
          fields: [
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*PR:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/pull\/99\|#99 Fix bug with weird chars &lt;&gt; and &pipe;>/,
              ),
            },
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*Commit:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/commit\/a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a\|a5028c0>/,
              ),
            },
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*Branch:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/tree\/master\|master>/,
              ),
            },
          ],
        },
      ];

      expect(slackMessage.text).toMatchInlineSnapshot(`"Build #1 completed"`);
      expect(slackMessage.blocks).toMatchObject(expectedBlocks);
    });

    it("shows the pull request head commit with its escaped title and author", async () => {
      const project = await factory.Project.create();
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        commit: "a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: bucket.id,
        prHeadCommit: "b7e3d05a9c14f862e0d7a3b1c6f9082d4e5a17c8",
      });
      await Commit.query().insert({
        projectId: project.id,
        sha: "b7e3d05a9c14f862e0d7a3b1c6f9082d4e5a17c8",
        title: "Ping <!channel> or <https://example.com|here>",
        authorName: "Jane <Doe>",
        source: "cli",
        jobStatus: "complete",
      });

      const slackMessage = await buildSlackMessage({
        isTestMessage: false,
        message: {
          event: "build.completed",
          payload: { build, compareScreenshotBucket: bucket },
        },
      });

      expect(slackMessage.blocks.at(-1)).toMatchObject({
        fields: expect.arrayContaining([
          {
            type: "mrkdwn",
            text: expect.stringMatching(
              /^\*Commit:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/commit\/b7e3d05a9c14f862e0d7a3b1c6f9082d4e5a17c8\|b7e3d05> Ping &lt;!channel&gt; or &lt;https:\/\/example\.com&pipe;here&gt;$/,
            ),
          },
          { type: "mrkdwn", text: "*Author:* Jane &lt;Doe&gt;" },
        ]),
      });
    });

    it("waits for the commit fetch still pending", async () => {
      const project = await factory.Project.create({
        githubRepositoryId: null,
      });
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        commit: "a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: bucket.id,
      });
      const commit = await Commit.query().insert({
        projectId: project.id,
        sha: bucket.commit,
        source: "github",
        jobStatus: "pending",
      });
      // The provider answered, and the job is about to settle the row.
      await commit.$query().patch({ title: "Fix the header" });
      const settled = delay(300).then(() =>
        commitJob.run(commit.id, { logger }),
      );

      const start = Date.now();
      const slackMessage = await buildSlackMessage({
        isTestMessage: false,
        message: {
          event: "build.completed",
          payload: { build, compareScreenshotBucket: bucket },
        },
      });
      await settled;

      expect(Date.now() - start).toBeLessThan(4_000);
      expect(slackMessage.blocks.at(-1)).toMatchObject({
        fields: expect.arrayContaining([
          { type: "mrkdwn", text: "*Commit:* a5028c0 Fix the header" },
        ]),
      });
    });
  });

  describe("event: build.reviewed", () => {
    it("returns text and blocks", async () => {
      const account = await factory.TeamAccount.create({
        slug: "awesome-team",
      });
      const repo = await factory.GithubRepository.create();
      const project = await factory.Project.create({
        accountId: account.id,
        githubRepositoryId: repo.id,
      });
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        commit: "a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a",
        screenshotCount: 12,
      });
      const pr = await factory.PullRequest.create({
        title: "Fix bug with weird chars <> and |",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        type: "check",
        githubPullRequestId: pr.id,
        compareScreenshotBucketId: bucket.id,
      });
      // A reviewer's name is theirs to choose: it must not ping the channel.
      const reviewer = await factory.UserAccount.create({ name: "<!channel>" });
      invariant(reviewer.userId, "A user account has a user");
      const buildReview = await factory.BuildReview.create({
        buildId: build.id,
        userId: reviewer.userId,
        state: "approved",
      });

      const slackMessage = await buildSlackMessage({
        isTestMessage: false,
        message: {
          event: "build.reviewed",
          payload: { build, compareScreenshotBucket: bucket, buildReview },
        },
      });

      const expectedBlocks = [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "*<http://localhost:3000/awesome-team/awesome-project/builds/1|Build #1>*",
          },
        },
        {
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text: "Project: *awesome-project*",
            },
          ],
        },
        {
          text: {
            text: "👍 Approved by &lt;!channel&gt;",
            type: "mrkdwn",
          },
          type: "section",
        },
        {
          type: "divider",
        },
        {
          type: "section",
          fields: [
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*PR:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/pull\/99\|#99 Fix bug with weird chars &lt;&gt; and &pipe;>/,
              ),
            },
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*Commit:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/commit\/a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a\|a5028c0>/,
              ),
            },
            {
              type: "mrkdwn",
              text: expect.stringMatching(
                /\*Branch:\* <https:\/\/github\.com\/login-\d+\/repo-\d+\/tree\/master\|master>/,
              ),
            },
          ],
        },
      ];

      expect(slackMessage.text).toMatchInlineSnapshot(
        `"Build #1: Approved by &lt;!channel&gt;"`,
      );
      expect(slackMessage.blocks).toMatchObject(expectedBlocks);
    });
  });
});
