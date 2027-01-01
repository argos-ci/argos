import { invariant } from "@argos/util/invariant";
import sharp from "sharp";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import config from "@/config";
import {
  type Build,
  BuildReview,
  File,
  type GithubPullRequest,
  type Project,
  type ScreenshotBucket,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { getS3Client, uploadFromBuffer } from "@/storage";

import { createTestHandlerApp } from "../test-util";
import { getBuildSummary } from "./getBuildSummary";

const app = createTestHandlerApp(getBuildSummary);

const MASK_KEY = "build-summary-mask.png";
const BASE_ARIA_KEY = "build-summary-base.aria.yml";
const HEAD_ARIA_KEY = "build-summary-head.aria.yml";

/** A transparent mask whose only changed pixels fill `rect`. */
async function createMask(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}) {
  const { left, top, ...size } = rect;
  return sharp({
    create: { width: 200, height: 100, channels: 4, background: "#0000" },
  })
    .composite([
      {
        input: { create: { ...size, channels: 4, background: "#f00" } },
        left,
        top,
      },
    ])
    .png()
    .toBuffer();
}

function getMetadata(name: string, browserVersion: string) {
  return {
    url: `http://localhost:3000/${name}`,
    viewport: { width: 200, height: 100 },
    browser: { name: "chromium", version: browserVersion },
    automationLibrary: { name: "@playwright/test", version: "1.0.0" },
    sdk: { name: "@argos-ci/playwright", version: "1.0.0" },
  };
}

type Scenario = {
  project: Project;
  pullRequest: GithubPullRequest;
  aria: { base: File; head: File };
  baseBucket: ScreenshotBucket;
  baseBuild: Build;
  /**
   * A build of the pull request that changes home, about and pricing. `images`
   * tells its screenshots from those of another build.
   */
  createBuild: (options: {
    images: string;
    props?: Partial<Build>;
  }) => Promise<Build>;
};

const test = base.extend<{ scenario: Scenario }>({
  scenario: async ({}, use) => {
    await setupDatabase();
    const [account, githubAccount] = await Promise.all([
      factory.TeamAccount.create({ slug: "acme" }),
      factory.GithubAccount.create({ login: "acme-inc" }),
    ]);
    const repository = await factory.GithubRepository.create({
      name: "website",
      githubAccountId: githubAccount.id,
    });
    const project = await factory.Project.create({
      accountId: account.id,
      name: "web",
      githubRepositoryId: repository.id,
    });
    await factory.createProjectToken({
      projects: [project],
      token: "the-awesome-token",
    });
    const pullRequest = await factory.PullRequest.create({
      number: 12,
      title: "Redesign the header",
      githubRepositoryId: repository.id,
    });
    const [home, about, pricing] = await factory.Test.createMany(3, [
      { projectId: project.id, name: "home.png" },
      { projectId: project.id, name: "about.png" },
      { projectId: project.id, name: "pricing.png" },
    ]);
    const [mask, baseAria, headAria] = await factory.File.createMany(3, [
      { key: MASK_KEY, type: "screenshotDiff", width: 200, height: 100 },
      { key: BASE_ARIA_KEY, type: "screenshot", contentType: "text/yaml" },
      { key: HEAD_ARIA_KEY, type: "screenshot", contentType: "text/yaml" },
    ]);
    invariant(home && about && pricing && mask && baseAria && headAria);
    const tests = { home, about, pricing };

    const baseBucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
      name: "default",
      branch: "main",
      commit: "a".repeat(40),
    });
    const baseBuild = await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: baseBucket.id,
      type: "reference",
    });

    const createBuild: Scenario["createBuild"] = async ({ images, props }) => {
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        name: "default",
        branch: "feature/header",
        commit: "b".repeat(40),
      });
      const build = await factory.Build.create({
        projectId: project.id,
        baseScreenshotBucketId: baseBucket.id,
        compareScreenshotBucketId: bucket.id,
        githubPullRequestId: pullRequest.id,
        prNumber: pullRequest.number,
        type: "check",
        conclusion: "changes-detected",
        stats: {
          failure: 0,
          added: 0,
          unchanged: 0,
          changed: 3,
          removed: 0,
          total: 3,
          retryFailure: 0,
          ignored: 0,
        },
        ...props,
      });
      for (const [name, group] of [
        ["home", "look-alike"],
        ["about", "look-alike"],
        ["pricing", null],
      ] as const) {
        const [baseScreenshot, compareScreenshot] =
          await factory.Screenshot.createMany(2, [
            {
              name: `${name}.png`,
              screenshotBucketId: baseBucket.id,
              testId: tests[name].id,
              s3Id: `base-${name}`,
              metadata: getMetadata(name, "1.0"),
            },
            {
              name: `${name}.png`,
              screenshotBucketId: bucket.id,
              testId: tests[name].id,
              s3Id: `${images}-${name}`,
              metadata: getMetadata(name, "2.0"),
            },
          ]);
        invariant(baseScreenshot && compareScreenshot);
        await factory.ScreenshotDiff.create({
          buildId: build.id,
          baseScreenshotId: baseScreenshot.id,
          compareScreenshotId: compareScreenshot.id,
          testId: tests[name].id,
          score: 0.1,
          fileId: mask.id,
          fingerprint: `fingerprint-${name}`,
          group,
        });
      }
      return build;
    };

    await use({
      project,
      pullRequest,
      aria: { base: baseAria, head: headAria },
      baseBucket,
      baseBuild,
      createBuild,
    });
  },
});

async function getSummary(build: Build, query = "") {
  const response = await request(app)
    .get(`/projects/acme/web/builds/${build.number}/summary${query}`)
    .set("Authorization", "Bearer the-awesome-token")
    .expect(200);
  return response.body;
}

describe("getBuildSummary", () => {
  beforeAll(async () => {
    z.globalRegistry.clear();
    const upload = (Key: string, contentType: string, buffer: Buffer) =>
      uploadFromBuffer({
        s3: getS3Client(),
        Bucket: config.get("s3.screenshotsBucket"),
        Key,
        contentType,
        buffer,
      });
    const mask = await createMask({ left: 20, top: 30, width: 40, height: 12 });
    await Promise.all([
      upload(MASK_KEY, "image/png", mask),
      upload(
        BASE_ARIA_KEY,
        "text/yaml",
        Buffer.from('- banner:\n  - link "Sign in"\n'),
      ),
      upload(
        HEAD_ARIA_KEY,
        "text/yaml",
        Buffer.from('- banner:\n  - link "Log in"\n'),
      ),
    ]);
  });

  test("links the build to its pull request, baseline and changes", async ({
    scenario,
  }) => {
    const build = await scenario.createBuild({ images: "new" });
    const summary = await getSummary(build);

    expect(summary).toMatchObject({
      number: build.number,
      status: "changes-detected",
      head: { branch: "feature/header", sha: "b".repeat(40) },
      base: {
        branch: "main",
        sha: "a".repeat(40),
        build: {
          number: scenario.baseBuild.number,
          url: `http://localhost:3000/acme/web/builds/${scenario.baseBuild.number}`,
        },
      },
      pullRequests: [
        {
          number: 12,
          title: "Redesign the header",
          url: "https://github.com/acme-inc/website/pull/12",
        },
      ],
      identicalBuild: null,
      metadataChanges: [
        { field: "browser.version", base: "1.0", head: "2.0", count: 3 },
      ],
      groups: [
        {
          group: "look-alike",
          status: "changed",
          count: 2,
          diffs: [{ name: "about.png" }, { name: "home.png" }],
        },
        {
          group: null,
          status: "changed",
          count: 1,
          diffs: [
            {
              name: "pricing.png",
              pageUrl: "http://localhost:3000/pricing",
              viewport: { width: 200, height: 100 },
              score: 0.1,
              flakiness: 0,
              occurrences: 0,
              regions: [{ x: 20, y: 30, width: 40, height: 12 }],
            },
          ],
        },
      ],
      pageInfo: { total: 2, page: 1, perPage: 20 },
    });
    // The links are signed again on each request, so they differ between pages.
    const example = {
      baseUrl: expect.stringContaining("base-pricing"),
      headUrl: expect.stringContaining("new-pricing"),
      diffUrl: expect.stringContaining(MASK_KEY),
    };
    expect(summary.groups[1].example).toEqual(example);

    const secondPage = await getSummary(build, "?perPage=1&page=2");
    expect(secondPage.groups).toEqual([{ ...summary.groups[1], example }]);
    expect(secondPage.pageInfo).toEqual({ total: 2, page: 2, perPage: 1 });
  });

  test("names the elements that changed from the attached ARIA snapshot", async ({
    scenario,
  }) => {
    const build = await scenario.createBuild({ images: "new" });
    const [baseScreenshot, compareScreenshot] =
      await factory.Screenshot.createMany(2, [
        {
          name: "home.aria.yml",
          parentName: "home.png",
          screenshotBucketId: scenario.baseBucket.id,
          fileId: scenario.aria.base.id,
        },
        {
          name: "home.aria.yml",
          parentName: "home.png",
          screenshotBucketId: build.compareScreenshotBucketId,
          fileId: scenario.aria.head.id,
        },
      ]);
    invariant(baseScreenshot && compareScreenshot);
    await factory.ScreenshotDiff.create({
      buildId: build.id,
      baseScreenshotId: baseScreenshot.id,
      compareScreenshotId: compareScreenshot.id,
      score: 1,
    });

    const summary = await getSummary(build);
    const diffs = summary.groups.flatMap(
      (group: { diffs: unknown[] }) => group.diffs,
    );
    expect(diffs).toHaveLength(3);
    expect(diffs).toContainEqual(
      expect.objectContaining({
        name: "home.png",
        textDiff:
          '@@ -1,2 +1,2 @@\n - banner:\n-  - link "Sign in"\n+  - link "Log in"',
      }),
    );
  });

  test("answers without the regions once the mask is deleted", async ({
    scenario,
  }) => {
    const build = await scenario.createBuild({ images: "new" });
    await File.query()
      .where("key", MASK_KEY)
      .patch({ key: "build-summary-deleted.png" });
    const summary = await getSummary(build);
    expect(summary.groups).toHaveLength(2);
    expect(summary.groups[0].diffs[0]).not.toHaveProperty("regions");
  });

  test("points to the reviewed build with the same images", async ({
    scenario,
  }) => {
    const user = await factory.User.create();
    await factory.UserAccount.create({ userId: user.id, slug: "jane" });
    const createEarlierBuild = (images: string, minutesAgo: number) =>
      scenario.createBuild({
        images,
        props: {
          createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        },
      });
    const reviewedBuild = await createEarlierBuild("new", 40);
    const latestBuild = await createEarlierBuild("new", 30);
    const otherBuild = await createEarlierBuild("other", 20);
    for (const { id: buildId } of [reviewedBuild, otherBuild]) {
      await factory.BuildReview.create({
        buildId,
        userId: user.id,
        state: "rejected",
      });
    }
    const build = await scenario.createBuild({ images: "new" });

    const summary = await getSummary(build);
    expect(summary.identicalBuild).toMatchObject({
      number: reviewedBuild.number,
      status: "rejected",
      reviews: [{ state: "rejected", user: { slug: "jane" }, agent: null }],
    });

    // A dismissed review says nothing about the changes anymore.
    await BuildReview.query()
      .where("buildId", reviewedBuild.id)
      .patch({ dismissedAt: new Date().toISOString(), dismissedById: user.id });
    const nextSummary = await getSummary(build);
    expect(nextSummary.identicalBuild).toMatchObject({
      number: latestBuild.number,
      status: "changes-detected",
      reviews: [],
    });
  });

  test("lists no change before the comparison is done", async ({
    scenario,
  }) => {
    const build = await scenario.createBuild({
      images: "new",
      props: { conclusion: null, stats: null },
    });
    expect(await getSummary(build)).toMatchObject({
      conclusion: null,
      stats: null,
      identicalBuild: null,
      metadataChanges: [],
      groups: [],
      pageInfo: { total: 0 },
    });
  });

  test("lists every pull request of a merge queue group", async ({
    scenario,
  }) => {
    const build = await scenario.createBuild({
      images: "new",
      props: { mergeQueue: true, githubPullRequestId: null, prNumber: null },
    });
    const otherPullRequest = await factory.PullRequest.create({
      number: 7,
      title: null,
      githubRepositoryId: scenario.pullRequest.githubRepositoryId,
    });
    for (const { id } of [scenario.pullRequest, otherPullRequest]) {
      await factory.BuildMergeQueueGhPullRequest.create({
        buildId: build.id,
        githubPullRequestId: id,
      });
    }
    const summary = await getSummary(build);
    expect(summary.pullRequests).toEqual([
      {
        number: 7,
        title: null,
        url: "https://github.com/acme-inc/website/pull/7",
      },
      {
        number: 12,
        title: "Redesign the header",
        url: "https://github.com/acme-inc/website/pull/12",
      },
    ]);
  });

  test("links a GitLab build to its merge request", async ({ scenario }) => {
    const gitlabProject = await factory.GitlabProject.create({
      pathWithNamespace: "acme/website",
    });
    await scenario.project.$query().patch({
      githubRepositoryId: null,
      gitlabProjectId: gitlabProject.id,
    });
    const build = await scenario.createBuild({
      images: "new",
      props: { githubPullRequestId: null, prNumber: 5 },
    });
    const summary = await getSummary(build);
    expect(summary.pullRequests).toEqual([
      {
        number: 5,
        title: null,
        url: "https://gitlab.com/acme/website/-/merge_requests/5",
      },
    ]);
  });
});
