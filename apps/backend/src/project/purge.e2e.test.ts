import { addDays, addHours } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { test as base, describe, expect, vi } from "vitest";

import {
  Account,
  Build,
  BuildReview,
  Comment,
  Deployment,
  File,
  MediaDiff,
  Project,
  Screenshot,
  ScreenshotBucket,
  ScreenshotDiff,
  ScreenshotDiffReview,
  Team,
  Test,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { purgeDeletedProjects } from "./purge";

const s3Send = vi.hoisted(() =>
  vi.fn(async (_command: DeleteObjectsCommand) => ({})),
);

vi.mock("@/storage/s3", () => ({
  getS3Client: () => ({ send: s3Send }),
}));

const now = new Date();
const twoHoursAgo = addHours(now, -2).toISOString();

/** Every key the purge asked storage to delete. */
function getDeletedKeys(): string[] {
  return s3Send.mock.calls.flatMap(
    ([command]) =>
      command.input.Delete?.Objects?.flatMap((object) => object.Key ?? []) ??
      [],
  );
}

/**
 * A project with a build comparing two screenshots, its diff, a review and a
 * comment: what deleting a project has to take with it.
 */
async function createProjectWithBuild(args: {
  accountId: string;
  deletedAt: string | null;
  compareFile: File;
}) {
  const project = await factory.Project.create({
    accountId: args.accountId,
    deletedAt: args.deletedAt,
  });
  const [baseBucket, compareBucket, test] = await Promise.all([
    factory.ScreenshotBucket.create({
      projectId: project.id,
      branch: "main",
      screenshotCount: 1,
    }),
    factory.ScreenshotBucket.create({
      projectId: project.id,
      branch: "jane/secret-feature",
      screenshotCount: 1,
    }),
    factory.Test.create({ projectId: project.id }),
  ]);
  const [build] = await Promise.all([
    factory.Build.create({
      projectId: project.id,
      baseScreenshotBucketId: baseBucket.id,
      compareScreenshotBucketId: compareBucket.id,
    }),
    factory.Deployment.create({ projectId: project.id }),
  ]);
  const { compareFile } = args;
  const [baseFile, diffFile] = await Promise.all([
    factory.File.create({ type: "screenshot" }),
    factory.File.create({ type: "screenshotDiff" }),
  ]);
  const [baseScreenshot, compareScreenshot] = await Promise.all([
    factory.Screenshot.create({
      screenshotBucketId: baseBucket.id,
      testId: test.id,
      fileId: baseFile.id,
      s3Id: baseFile.key,
    }),
    factory.Screenshot.create({
      screenshotBucketId: compareBucket.id,
      testId: test.id,
      fileId: compareFile.id,
      s3Id: compareFile.key,
    }),
  ]);
  const [diff, review] = await Promise.all([
    factory.ScreenshotDiff.create({
      buildId: build.id,
      baseScreenshotId: baseScreenshot.id,
      compareScreenshotId: compareScreenshot.id,
      testId: test.id,
      fileId: diffFile.id,
      s3Id: diffFile.key,
    }),
    factory.BuildReview.create({ buildId: build.id }),
  ]);
  await Promise.all([
    factory.ScreenshotDiffReview.create({
      buildReviewId: review.id,
      screenshotDiffId: diff.id,
    }),
    factory.Comment.create({ buildId: build.id }),
  ]);
  return { project, baseFile, compareFile, diffFile };
}

async function getProjectContent(projectId: string) {
  const [
    builds,
    screenshots,
    diffs,
    diffReviews,
    reviews,
    comments,
    tests,
    deployments,
  ] = await Promise.all([
    Build.query().where("projectId", projectId).resultSize(),
    Screenshot.query()
      .joinRelated("screenshotBucket")
      .where("screenshotBucket.projectId", projectId)
      .resultSize(),
    ScreenshotDiff.query()
      .joinRelated("build")
      .where("build.projectId", projectId)
      .resultSize(),
    ScreenshotDiffReview.query()
      .joinRelated("screenshotDiff.build")
      .where("screenshotDiff:build.projectId", projectId)
      .resultSize(),
    BuildReview.query()
      .joinRelated("build")
      .where("build.projectId", projectId)
      .resultSize(),
    Comment.query()
      .joinRelated("build")
      .where("build.projectId", projectId)
      .resultSize(),
    Test.query().where("projectId", projectId).resultSize(),
    Deployment.query().where("projectId", projectId).resultSize(),
  ]);
  return {
    builds,
    screenshots,
    diffs,
    diffReviews,
    reviews,
    comments,
    tests,
    deployments,
  };
}

const emptyProject = {
  builds: 0,
  screenshots: 0,
  diffs: 0,
  diffReviews: 0,
  reviews: 0,
  comments: 0,
  tests: 0,
  deployments: 0,
};

const test = base.extend<{ account: Account }>({
  account: async ({}, use) => {
    await setupDatabase();
    s3Send.mockClear();
    await use(await factory.TeamAccount.create());
  },
});

describe("purgeDeletedProjects", () => {
  test("purges a deleted project, and keeps the screenshots it billed", async ({
    account,
  }) => {
    // Keys are content hashes, so another project can store the same bytes.
    const sharedFile = await factory.File.create({ type: "screenshot" });
    const deleted = await createProjectWithBuild({
      accountId: account.id,
      deletedAt: twoHoursAgo,
      compareFile: sharedFile,
    });
    const live = await createProjectWithBuild({
      accountId: account.id,
      deletedAt: null,
      compareFile: sharedFile,
    });
    const usage = () =>
      account.$getScreenshotCountBetween(addDays(now, -1), "now");
    const usageBefore = await usage();

    await purgeDeletedProjects(now);

    expect(await getProjectContent(deleted.project.id)).toEqual(emptyProject);
    expect(await getProjectContent(live.project.id)).toEqual({
      builds: 1,
      screenshots: 2,
      diffs: 1,
      diffReviews: 1,
      reviews: 1,
      comments: 1,
      tests: 1,
      deployments: 1,
    });

    // Files only the deleted project used go, from storage too.
    expect(getDeletedKeys().toSorted()).toEqual(
      [deleted.baseFile.key, deleted.diffFile.key].toSorted(),
    );
    const files = await File.query().whereIn("id", [
      deleted.baseFile.id,
      deleted.diffFile.id,
      sharedFile.id,
    ]);
    expect(files.map((file) => file.id)).toEqual([sharedFile.id]);

    // The row and its buckets stay for the usage, without the branches.
    const shell = await Project.query()
      .findById(deleted.project.id)
      .throwIfNotFound();
    expect(shell.purgedAt).not.toBeNull();
    const buckets = await ScreenshotBucket.query().where(
      "projectId",
      deleted.project.id,
    );
    expect(
      buckets.map(({ branch, commit, name, screenshotCount }) => ({
        branch,
        commit,
        name,
        screenshotCount,
      })),
    ).toEqual([
      { branch: "", commit: "", name: "", screenshotCount: 1 },
      { branch: "", commit: "", name: "", screenshotCount: 1 },
    ]);
    expect(await usage()).toEqual(usageBefore);
  });

  test("leaves a project deleted less than an hour ago", async ({
    account,
  }) => {
    const { project } = await createProjectWithBuild({
      accountId: account.id,
      deletedAt: addHours(now, -0.5).toISOString(),
      compareFile: await factory.File.create({ type: "screenshot" }),
    });

    await purgeDeletedProjects(now);

    expect(await getProjectContent(project.id)).not.toEqual(emptyProject);
    expect(s3Send).not.toHaveBeenCalled();
  });

  test("deletes the object of a screenshot stored before files were recorded", async ({
    account,
  }) => {
    const deleted = await factory.Project.create({
      accountId: account.id,
      deletedAt: twoHoursAgo,
    });
    const live = await factory.Project.create({ accountId: account.id });
    const [deletedBucket, liveBucket] = await Promise.all([
      factory.ScreenshotBucket.create({ projectId: deleted.id }),
      factory.ScreenshotBucket.create({ projectId: live.id }),
    ]);
    await Promise.all([
      factory.Screenshot.create({
        screenshotBucketId: deletedBucket.id,
        s3Id: "legacy-key",
      }),
      factory.Screenshot.create({
        screenshotBucketId: deletedBucket.id,
        s3Id: "legacy-shared-key",
      }),
      factory.Screenshot.create({
        screenshotBucketId: liveBucket.id,
        s3Id: "legacy-shared-key",
      }),
    ]);

    await purgeDeletedProjects(now);

    expect(getDeletedKeys()).toEqual(["legacy-key"]);
  });

  test("deletes the media bytes, masks included", async ({ account }) => {
    const project = await factory.Project.create({
      accountId: account.id,
      deletedAt: twoHoursAgo,
    });
    const { media, version: before } = await factory.createMediaWithVersion({
      media: { projectId: project.id },
      version: { key: "media/1/before.png" },
    });
    const after = await factory.MediaVersion.create({
      mediaId: media.id,
      number: 2,
      key: "media/1/after.png",
    });
    await MediaDiff.query().insert({
      beforeMediaVersionId: before.id,
      afterMediaVersionId: after.id,
      jobStatus: "complete",
      key: "media/1/diffs/mask.png",
    });

    await purgeDeletedProjects(now);

    expect(getDeletedKeys().toSorted()).toEqual([
      "media/1/after.png",
      "media/1/before.png",
      "media/1/diffs/mask.png",
    ]);
  });

  test("deletes a deleted account once its projects are gone", async ({
    account,
  }) => {
    invariant(account.teamId, "A team account has a team");
    await account.$query().patch({ deletedAt: twoHoursAgo });
    const { project } = await createProjectWithBuild({
      accountId: account.id,
      deletedAt: twoHoursAgo,
      compareFile: await factory.File.create({ type: "screenshot" }),
    });

    await purgeDeletedProjects(now);

    expect(await getProjectContent(project.id)).toEqual(emptyProject);
    await expect(
      ScreenshotBucket.query().where("projectId", project.id),
    ).resolves.toEqual([]);
    await expect(Project.query().findById(project.id)).resolves.toBeUndefined();
    await expect(Account.query().findById(account.id)).resolves.toBeUndefined();
    await expect(
      Team.query().findById(account.teamId),
    ).resolves.toBeUndefined();
  });
});
