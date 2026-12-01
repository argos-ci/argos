import { randomUUID } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import sharp from "sharp";
import request from "supertest";
import {
  afterAll,
  test as base,
  beforeAll,
  describe,
  expect,
  vi,
} from "vitest";
import z from "zod";

import config from "@/config";
import {
  DiffRerun,
  UserAccessTokenScope,
  type Account,
  type Build,
  type Project,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import { diffRerunJob } from "@/diff-rerun/job";
import { quitAmqp } from "@/job-core";
import logger from "@/logger";
import { getS3Client, uploadFromBuffer } from "@/storage";

import { createTestHandlerApp } from "../test-util";
import { createDiffRerun, getDiffRerun } from "./diffReruns";

// Real images go through storage and the diff engine.
vi.setConfig({ testTimeout: 30_000 });

const app = createTestHandlerApp(createDiffRerun, getDiffRerun);
const PROJECT_TOKEN = "diff-rerun-project-token";

/** Keys no earlier run used: the bucket outlives the database. */
const prefix = `test/diff-reruns/${randomUUID()}`;
const keys = {
  white: `${prefix}/white.png`,
  // A 6x6 change: reported by "standard", under "relaxed"'s 200 pixels.
  square6: `${prefix}/square-6.png`,
  // A 2x2 change: under "standard"'s 20 pixels, reported by "strict".
  square2: `${prefix}/square-2.png`,
  missing: `${prefix}/missing.png`,
};

async function createImage(square: number): Promise<Buffer> {
  const image = sharp({
    create: {
      width: 1000,
      height: 1000,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  });
  if (square === 0) {
    return image.png().toBuffer();
  }
  const red = await sharp({
    create: {
      width: square,
      height: square,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return image
    .composite([{ input: red, top: 400, left: 400 }])
    .png()
    .toBuffer();
}

beforeAll(async () => {
  z.globalRegistry.clear();
  const s3 = getS3Client();
  const images: [string, number][] = [
    [keys.white, 0],
    [keys.square6, 6],
    [keys.square2, 2],
  ];
  await Promise.all(
    images.map(async ([key, square]) =>
      uploadFromBuffer({
        s3,
        Bucket: config.get("s3.screenshotsBucket"),
        Key: key,
        buffer: await createImage(square),
        contentType: "image/png",
      }),
    ),
  );
});

afterAll(async () => {
  await quitAmqp();
});

const test = base.extend<{
  account: Account;
  project: Project;
  build: Build;
}>({
  account: async ({}, use) => {
    await setupDatabase();
    await use(await factory.TeamAccount.create({ slug: "acme" }));
  },
  project: async ({ account }, use) => {
    const project = await factory.Project.create({
      accountId: account.id,
      name: "web",
    });
    await factory.createProjectToken({
      projects: [project],
      token: PROJECT_TOKEN,
    });
    await use(project);
  },
  build: async ({ project }, use) => {
    const [baseBucket, compareBucket] =
      await factory.ScreenshotBucket.createMany(2, [
        { projectId: project.id, name: "base" },
        { projectId: project.id, name: "head" },
      ]);
    invariant(baseBucket && compareBucket);
    const build = await factory.Build.create({
      projectId: project.id,
      baseScreenshotBucketId: baseBucket.id,
      compareScreenshotBucketId: compareBucket.id,
      conclusion: "changes-detected",
    });
    const pairs: {
      name: string;
      base: string | null;
      head: string;
      score: number | null;
    }[] = [
      {
        name: "small-change.png",
        base: keys.white,
        head: keys.square6,
        score: 0.000036,
      },
      {
        name: "tiny-change.png",
        base: keys.white,
        head: keys.square2,
        score: 0,
      },
      { name: "expired.png", base: keys.white, head: keys.missing, score: 0.5 },
      // Identical files: no settings can report them.
      { name: "same.png", base: keys.white, head: keys.white, score: 0 },
      // No baseline: nothing to compare.
      { name: "added.png", base: null, head: keys.square6, score: null },
    ];
    for (const pair of pairs) {
      const baseScreenshot = pair.base
        ? await factory.Screenshot.create({
            screenshotBucketId: baseBucket.id,
            name: pair.name,
            s3Id: pair.base,
          })
        : null;
      const compareScreenshot = await factory.Screenshot.create({
        screenshotBucketId: compareBucket.id,
        name: pair.name,
        s3Id: pair.head,
      });
      await factory.ScreenshotDiff.create({
        buildId: build.id,
        baseScreenshotId: baseScreenshot?.id ?? null,
        compareScreenshotId: compareScreenshot.id,
        score: pair.score,
      });
    }
    await use(build);
  },
});

const rerunsPath = (build: Build) =>
  `/projects/acme/web/builds/${build.number}/diff-reruns`;

async function rerun(build: Build, diff: unknown) {
  const created = await request(app)
    .post(rerunsPath(build))
    .query({ wait: 0 })
    .set("Authorization", `Bearer ${PROJECT_TOKEN}`)
    .send({ diff })
    .expect(201);
  expect(created.body).toMatchObject({ status: "pending", diff });
  // No worker in tests: run the job the request queued.
  await diffRerunJob.run(created.body.id, { logger });
  const res = await request(app)
    .get(`${rerunsPath(build)}/${created.body.id}`)
    .query({ wait: 0 })
    .set("Authorization", `Bearer ${PROJECT_TOKEN}`)
    .expect(200);
  expect(res.body.status).toBe("complete");
  return res.body;
}

describe("diff reruns", () => {
  test("reports the changes other settings would not report", async ({
    build,
  }) => {
    const result = await rerun(build, "relaxed");

    expect(result).toMatchObject({ total: 3, skipped: 0 });
    // Changes first, then by name.
    expect(result.snapshots).toEqual([
      expect.objectContaining({
        name: "expired.png",
        changedBefore: true,
        changed: null,
        outcome: "unavailable",
      }),
      expect.objectContaining({
        name: "small-change.png",
        changedBefore: true,
        changed: false,
        outcome: "compared",
        score: 0,
        detectors: [
          { reported: false, score: 0.000036 },
          { reported: false, score: 0.000036 },
        ],
      }),
      expect.objectContaining({
        name: "tiny-change.png",
        changedBefore: false,
        changed: false,
        outcome: "compared",
      }),
    ]);
  });

  test("reports the changes other settings would start reporting", async ({
    build,
  }) => {
    const result = await rerun(build, "strict");

    expect(
      result.snapshots.map(
        (snapshot: { name: string; changed: boolean | null }) => [
          snapshot.name,
          snapshot.changed,
        ],
      ),
    ).toEqual([
      ["expired.png", null],
      ["small-change.png", true],
      ["tiny-change.png", true],
    ]);
  });

  test("returns the same rerun for the same settings", async ({ build }) => {
    const diff = {
      detectors: [{ colorThreshold: 0.1, minDiffArea: "3px" }],
    };
    const first = await rerun(build, diff);

    const again = await request(app)
      .post(rerunsPath(build))
      .query({ wait: 0 })
      .set("Authorization", `Bearer ${PROJECT_TOKEN}`)
      .send({ diff })
      .expect(200);

    expect(again.body).toMatchObject({ id: first.id, status: "complete" });
    expect(again.body.snapshots).toEqual(first.snapshots);
  });

  test("refuses a build still comparing its snapshots", async ({ project }) => {
    const build = await factory.Build.create({
      projectId: project.id,
      jobStatus: "progress",
      conclusion: null,
    });

    const res = await request(app)
      .post(rerunsPath(build))
      .query({ wait: 0 })
      .set("Authorization", `Bearer ${PROJECT_TOKEN}`)
      .send({ diff: "relaxed" })
      .expect(409);

    expect(res.body.error).toBe(
      "This build is still comparing its snapshots. Try again once it completes.",
    );
  });

  test("refuses a fourth rerun while three are in progress", async ({
    build,
  }) => {
    await DiffRerun.query().insert(
      (["strict", "sensitive", "tolerant"] as const).map((diffConfig) => ({
        buildId: build.id,
        diffConfig,
        jobStatus: "pending" as const,
      })),
    );

    const res = await request(app)
      .post(rerunsPath(build))
      .query({ wait: 0 })
      .set("Authorization", `Bearer ${PROJECT_TOKEN}`)
      .send({ diff: "relaxed" })
      .expect(429);

    expect(res.body.error).toBe(
      "This project already has 3 reruns in progress. Try again once one completes.",
    );
  });

  test("keeps out team members who can only view the project", async ({
    account,
    project,
    build,
  }) => {
    invariant(account.teamId);
    const user = await factory.User.create();
    await Promise.all([
      factory.UserAccount.create({ userId: user.id }),
      factory.TeamUser.create({
        teamId: account.teamId,
        userId: user.id,
        userLevel: "contributor",
      }),
      factory.ProjectUser.create({
        projectId: project.id,
        userId: user.id,
        userLevel: "viewer",
      }),
    ]);
    const token = `arp_${"v".repeat(36)}`;
    const userAccessToken = await factory.UserAccessToken.create({
      userId: user.id,
      token: hashToken(token),
    });
    await UserAccessTokenScope.query().insert({
      userAccessTokenId: userAccessToken.id,
      accountId: account.id,
    });

    const res = await request(app)
      .post(rerunsPath(build))
      .query({ wait: 0 })
      .set("Authorization", `Bearer ${token}`)
      .send({ diff: "relaxed" })
      .expect(403);

    expect(res.body.error).toBe(
      "You do not have permission to rerun this build's comparisons",
    );
    expect(await DiffRerun.query().resultSize()).toBe(0);
  });
});
