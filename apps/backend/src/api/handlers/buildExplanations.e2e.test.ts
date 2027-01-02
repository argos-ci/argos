import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  UserAccessTokenScope,
  type Build,
  type Project,
  type ScreenshotDiff,
  type User,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { buildExplanations } from "./buildExplanations";

const app = createTestHandlerApp(buildExplanations);

type SeededBuild = {
  build: Build;
  home: ScreenshotDiff;
  about: ScreenshotDiff;
  unchanged: ScreenshotDiff;
};

/** A build with two changes, "home" and "about", and an unchanged snapshot. */
async function seedBuild(input: {
  project: Project;
  createdAt: string;
  fingerprints: { home: string; about: string };
}): Promise<SeededBuild> {
  const { project, createdAt, fingerprints } = input;
  const bucket = await factory.ScreenshotBucket.create({
    projectId: project.id,
    branch: "feature/inter",
    name: "default",
  });
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucket.id,
    conclusion: "changes-detected",
    createdAt,
  });
  const createDiff = async (score: number, fingerprint: string | null) => {
    const [base, compare] = await factory.Screenshot.createMany(2);
    invariant(base && compare);
    return factory.ScreenshotDiff.create({
      buildId: build.id,
      baseScreenshotId: base.id,
      compareScreenshotId: compare.id,
      score,
      fingerprint,
    });
  };
  return {
    build,
    home: await createDiff(0.2, fingerprints.home),
    about: await createDiff(0.4, fingerprints.about),
    unchanged: await createDiff(0, null),
  };
}

async function createToken(input: {
  user: User;
  project: Project;
  token: string;
}): Promise<string> {
  const { user, project, token } = input;
  const userAccessToken = await factory.UserAccessToken.create({
    userId: user.id,
    token: hashToken(token),
  });
  await UserAccessTokenScope.query().insert({
    userAccessTokenId: userAccessToken.id,
    accountId: project.accountId,
  });
  return token;
}

const test = base.extend<{
  project: Project;
  members: { token: string; otherToken: string };
  previous: SeededBuild;
  current: SeededBuild;
}>({
  project: async ({}, use) => {
    await setupDatabase();
    const teamAccount = await factory.TeamAccount.create({ slug: "acme" });
    const project = await factory.Project.create({
      accountId: teamAccount.id,
      name: "web",
    });
    await use(project);
  },
  members: async ({ project }, use) => {
    const { account } = await project.$fetchGraph("account");
    const { teamId } = account;
    invariant(teamId);
    const createMemberToken = async (token: string) => {
      const user = await factory.User.create();
      await factory.UserAccount.create({ userId: user.id });
      await factory.TeamUser.create({
        teamId,
        userId: user.id,
        userLevel: "owner",
      });
      return createToken({ user, project, token });
    };
    await use({
      token: await createMemberToken(`arp_${"e".repeat(36)}`),
      otherToken: await createMemberToken(`arp_${"f".repeat(36)}`),
    });
  },
  previous: async ({ project }, use) => {
    await use(
      await seedBuild({
        project,
        createdAt: new Date(Date.now() - 1000).toISOString(),
        fingerprints: { home: "home-inter", about: "about-inter" },
      }),
    );
  },
  // The home page kept its change, the about page changed again.
  current: async ({ project, previous }, use) => {
    void previous;
    await use(
      await seedBuild({
        project,
        createdAt: new Date().toISOString(),
        fingerprints: { home: "home-inter", about: "about-inter-v2" },
      }),
    );
  },
});

function getPath(build: Build, explanationId?: string): string {
  const path = `/projects/acme/web/builds/${build.number}/explanations`;
  return explanationId ? `${path}/${explanationId}` : path;
}

function explain(input: {
  build: Build;
  token: string;
  verdict?: string;
  reason?: string;
  diffs: ScreenshotDiff[];
}) {
  return request(app)
    .post(getPath(input.build))
    .set("Authorization", `Bearer ${input.token}`)
    .set("user-agent", "argos-cli/6.9.0 node/22.11.0 agent/claude")
    .send({
      verdict: input.verdict ?? "expected",
      reason: input.reason ?? "Symbols now render in Inter.",
      screenshotDiffIds: input.diffs.map((diff) => diff.id),
    });
}

async function list(build: Build, token: string) {
  const res = await request(app)
    .get(getPath(build))
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  return res.body;
}

describe("build explanations", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  test("records the reason, the diffs it covers and the agent behind it", async ({
    members,
    current,
  }) => {
    const { build, home, about } = current;
    expect(await list(build, members.token)).toEqual({
      explanations: [],
      unexplainedScreenshotDiffIds: [],
    });

    const res = await explain({
      build,
      token: members.token,
      diffs: [home],
    }).expect(201);

    expect(res.body).toMatchObject({
      buildNumber: build.number,
      verdict: "expected",
      reason: "Symbols now render in Inter.",
      screenshotDiffIds: [home.id],
      agent: { id: "claude-code", name: "Claude Code" },
    });
    expect(await list(build, members.token)).toEqual({
      explanations: [res.body],
      unexplainedScreenshotDiffIds: [about.id],
    });
  });

  test("lists unexpected and unsure changes first", async ({
    members,
    current,
  }) => {
    const { build, home, about } = current;
    const { token } = members;
    await explain({ build, token, diffs: [home] }).expect(201);
    for (const verdict of ["unsure", "unexpected"]) {
      await explain({ build, token, verdict, diffs: [about] }).expect(201);
    }
    const { explanations } = await list(build, token);
    expect(
      explanations.map((item: { verdict: string }) => item.verdict),
    ).toEqual(["unexpected", "unsure", "expected"]);
  });

  test("rejects diffs that are not changes of the build", async ({
    members,
    previous,
    current,
  }) => {
    const { build, home, unchanged } = current;
    const res = await explain({
      build,
      token: members.token,
      diffs: [home, unchanged, previous.home],
    }).expect(400);
    expect(res.body.error).toContain(`${unchanged.id}, ${previous.home.id}.`);
    const { explanations } = await list(build, members.token);
    expect(explanations).toEqual([]);
  });

  test("attaches an ARIA snapshot's explanation to its screenshot", async ({
    members,
    current,
  }) => {
    const { build, home } = current;
    const { compareScreenshot } = await home.$fetchGraph("compareScreenshot");
    invariant(compareScreenshot);
    const [base, compare] = await factory.Screenshot.createMany(2, {
      parentName: compareScreenshot.name,
    });
    invariant(base && compare);
    const aria = await factory.ScreenshotDiff.create({
      buildId: build.id,
      baseScreenshotId: base.id,
      compareScreenshotId: compare.id,
      score: 0.1,
    });
    const res = await explain({
      build,
      token: members.token,
      diffs: [aria, home],
    }).expect(201);
    expect(res.body.screenshotDiffIds).toEqual([home.id]);
  });

  test("lets only the author update and delete an explanation", async ({
    members,
    current,
  }) => {
    const { build, home, about } = current;
    const created = await explain({
      build,
      token: members.token,
      diffs: [home],
    }).expect(201);
    const path = getPath(build, created.body.id);

    for (const method of ["patch", "delete"] as const) {
      await request(app)
        [method](path)
        .set("Authorization", `Bearer ${members.otherToken}`)
        .send({ verdict: "unexpected" })
        .expect(403);
    }

    const updated = await request(app)
      .patch(path)
      .set("Authorization", `Bearer ${members.token}`)
      .send({ verdict: "unsure", screenshotDiffIds: [about.id] })
      .expect(200);
    expect(updated.body).toMatchObject({
      verdict: "unsure",
      reason: "Symbols now render in Inter.",
      screenshotDiffIds: [about.id],
    });

    await request(app)
      .delete(path)
      .set("Authorization", `Bearer ${members.token}`)
      .expect(200);
    expect(await list(build, members.token)).toEqual({
      explanations: [],
      unexplainedScreenshotDiffIds: [],
    });
  });

  test("carries an explanation over to the changes that stay identical", async ({
    members,
    previous,
    current,
  }) => {
    const { token } = members;
    const written = await explain({
      build: previous.build,
      token,
      diffs: [previous.home, previous.about],
    }).expect(201);

    // The about page changed again, so what was said about it no longer holds.
    expect(await list(current.build, token)).toEqual({
      explanations: [{ ...written.body, screenshotDiffIds: [current.home.id] }],
      unexplainedScreenshotDiffIds: [current.about.id],
    });

    // Explained again on this build, the earlier reason gives way.
    const rewritten = await explain({
      build: current.build,
      token,
      reason: "The font is Inter 4.",
      diffs: [current.home],
    }).expect(201);
    const { explanations } = await list(current.build, token);
    expect(explanations).toEqual([rewritten.body]);

    // It belongs to the build it was written on.
    await request(app)
      .delete(getPath(current.build, written.body.id))
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
  });
});
