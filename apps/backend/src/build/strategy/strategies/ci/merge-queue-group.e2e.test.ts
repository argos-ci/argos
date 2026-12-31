import { invariant } from "@argos/util/invariant";
import { test as baseTest, describe, expect } from "vitest";

import type { Build, Project, Screenshot } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { CIStrategy } from "./index";

const MAIN_COMMIT = "a".repeat(40);

type QueuedPullRequest = {
  id: string;
  branch: string;
  /** The screenshot changed by the pull request, and approved on it. */
  approved: Screenshot;
};

type Fixtures = {
  project: Project;
  main: { home: Screenshot; about: Screenshot };
  /** First in the queue, changes "home". */
  first: QueuedPullRequest;
  /** Second in the queue, changes "about". */
  second: QueuedPullRequest;
};

async function createScreenshots(
  bucket: { projectId: string; branch: string; commit?: string },
  names: string[],
) {
  const { id } = await factory.ScreenshotBucket.create(bucket);
  const screenshots = await factory.Screenshot.createMany(
    names.length,
    names.map((name) => ({ name, screenshotBucketId: id })),
  );
  return { bucketId: id, screenshots };
}

async function createQueuedPullRequest(
  project: Project,
  base: Screenshot,
): Promise<QueuedPullRequest> {
  const branch = `change-${base.name}`;
  const { id } = await factory.PullRequest.create();
  const { bucketId, screenshots } = await createScreenshots(
    { projectId: project.id, branch },
    [base.name],
  );
  const [approved] = screenshots;
  invariant(approved);
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucketId,
    githubPullRequestId: id,
    type: "check",
    conclusion: "changes-detected",
  });
  await factory.ScreenshotDiff.create({
    buildId: build.id,
    baseScreenshotId: base.id,
    compareScreenshotId: approved.id,
    score: 0.5,
  });
  await factory.BuildReview.create({ buildId: build.id, state: "approved" });
  return { id, branch, approved };
}

/**
 * Create the queue build of a group, in the order of the queue. Like the SDK
 * does, it is linked to the last pull request and lists them all.
 */
async function createQueueBuild(project: Project, group: QueuedPullRequest[]) {
  const last = group.at(-1);
  invariant(last);
  const { bucketId } = await createScreenshots(
    { projectId: project.id, branch: last.branch },
    ["home", "about"],
  );
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucketId,
    githubPullRequestId: last.id,
    baseCommit: MAIN_COMMIT,
    mergeQueue: true,
    type: "check",
    conclusion: "no-changes",
  });
  await factory.BuildMergeQueueGhPullRequest.createMany(
    group.length,
    group.map(({ id }) => ({ buildId: build.id, githubPullRequestId: id })),
  );
  return build;
}

/** Get the screenshots a build is compared with, by name. */
async function getBaseline(build: Build) {
  const context = await CIStrategy.getContext(build);
  invariant(context);
  const { baseBucket } = await CIStrategy.getBase(build, context);
  invariant(baseBucket?.screenshots);
  return Object.fromEntries(
    baseBucket.screenshots.map(({ name, id }) => [name, id]),
  );
}

const test = baseTest.extend<Fixtures>({
  project: async ({}, use) => {
    await setupDatabase();
    await use(await factory.Project.create({ githubRepositoryId: null }));
  },
  main: async ({ project }, use) => {
    const { bucketId, screenshots } = await createScreenshots(
      { projectId: project.id, branch: "main", commit: MAIN_COMMIT },
      ["home", "about"],
    );
    await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: bucketId,
      type: "reference",
    });
    const [home, about] = screenshots;
    invariant(home && about);
    await use({ home, about });
  },
  first: async ({ project, main }, use) => {
    await use(await createQueuedPullRequest(project, main.home));
  },
  second: async ({ project, main }, use) => {
    await use(await createQueuedPullRequest(project, main.about));
  },
});

describe("merge queue group of several pull requests", () => {
  test("applies the changes approved on a pull request ahead whose own queue build is complete", async ({
    project,
    first,
    second,
  }) => {
    await createQueueBuild(project, [first]);
    const build = await createQueueBuild(project, [first, second]);

    expect(await getBaseline(build)).toEqual({
      home: first.approved.id,
      about: second.approved.id,
    });
  });

  test("leaves out the changes of a pull request removed from the queue", async ({
    project,
    main,
    first,
    second,
  }) => {
    await createQueueBuild(project, [first, second]);
    const build = await createQueueBuild(project, [second]);

    expect(await getBaseline(build)).toEqual({
      home: main.home.id,
      about: second.approved.id,
    });
  });
});
