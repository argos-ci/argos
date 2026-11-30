import { beforeEach, describe, expect, it } from "vitest";

import { factory, setupDatabase } from "@/database/testing";

import { detailsBlock } from "./blocks";

describe("detailsBlock", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  // Anyone who can push a commit writes these, a fork's author included, and
  // the bot posts them into the team's channel.
  it("escapes the commit title and author", async () => {
    const project = await factory.Project.create({ githubRepositoryId: null });
    const compareScreenshotBucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
    });
    const build = await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: compareScreenshotBucket.id,
    });

    const block = detailsBlock({
      build,
      project,
      compareScreenshotBucket,
      commit: {
        sha: "a5028c0b1f4d5e2f3a6b7c8d9e0f1d2a3a4a5a6a",
        title: "Ping <!channel> or <https://example.com|here>",
        authorName: "Jane <Doe>",
      },
      pullRequest: null,
    });

    expect(block).toMatchObject({
      fields: expect.arrayContaining([
        {
          type: "mrkdwn",
          text: "*Commit:* a5028c0 Ping &lt;!channel&gt; or &lt;https://example.com&pipe;here&gt;",
        },
        { type: "mrkdwn", text: "*Author:* Jane &lt;Doe&gt;" },
      ]),
    });
  });
});
