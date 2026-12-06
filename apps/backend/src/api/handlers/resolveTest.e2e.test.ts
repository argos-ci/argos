import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  Account,
  AuditTrail,
  Project,
  Test,
  TestNotificationSubscription,
  TestResolution,
  User,
  UserAccessTokenScope,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import { formatTestId } from "@/util/test-id";

import { createTestHandlerApp } from "../test-util";
import { getTest } from "./getTest";
import { resolveTest, unresolveTest } from "./resolveTest";

const app = createTestHandlerApp(resolveTest, unresolveTest, getTest);

const COMMIT = "a".repeat(40);

async function createScopedPatToken(input: {
  user: User;
  account: Account;
  token: string;
}): Promise<string> {
  const userAccessToken = await factory.UserAccessToken.create({
    userId: input.user.id,
    token: hashToken(input.token),
  });
  await UserAccessTokenScope.query().insert({
    userAccessTokenId: userAccessToken.id,
    accountId: input.account.id,
  });
  return input.token;
}

const test = base.extend<{
  user: User;
  account: Account;
  project: Project;
  test: Test;
  testId: string;
  token: string;
}>({
  user: async ({}, use) => {
    await setupDatabase();
    const user = await factory.User.create();
    await factory.UserAccount.create({ userId: user.id });
    await use(user);
  },
  account: async ({ user }, use) => {
    const account = await factory.TeamAccount.create({ slug: "acme" });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: user.id,
      userLevel: "owner",
    });
    await use(account);
  },
  project: async ({ account }, use) => {
    await use(
      await factory.Project.create({ accountId: account.id, name: "web" }),
    );
  },
  test: async ({ project }, use) => {
    await use(await factory.Test.create({ projectId: project.id }));
  },
  testId: async ({ test }, use) => {
    await use(formatTestId({ projectName: "web", testId: test.id }));
  },
  token: async ({ user, account }, use) => {
    await use(
      await createScopedPatToken({
        user,
        account,
        token: `arp_${"e".repeat(36)}`,
      }),
    );
  },
});

describe("resolveTest / unresolveTest", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  test("resolves a test from now on and follows it", async ({
    user,
    test,
    testId,
    token,
  }) => {
    const res = await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body).toMatchObject({
      status: "resolved",
      commit: null,
      pullRequest: null,
      regressedAt: null,
      regressedBuild: null,
      resolvedBy: { id: expect.any(String) },
    });

    const [resolution, trails, subscription] = await Promise.all([
      TestResolution.query().findOne({ testId: test.id }),
      AuditTrail.query().where({ testId: test.id }),
      TestNotificationSubscription.query().findOne({
        testId: test.id,
        userId: user.id,
      }),
    ]);
    expect(resolution).toMatchObject({
      status: "resolved",
      resolvedById: user.id,
      commit: null,
    });
    expect(trails.map((trail) => trail.action)).toEqual(["test.resolved"]);
    expect(subscription?.isSubscribed()).toBe(true);
  });

  test("resolves a test in a commit, and resolving again clears a regression", async ({
    test,
    testId,
    token,
  }) => {
    await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(200);
    await TestResolution.query()
      .where({ testId: test.id })
      .patch({ status: "regressed", regressedAt: new Date().toISOString() });

    const res = await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .send({ commit: COMMIT })
      .expect(200);

    expect(res.body).toMatchObject({
      status: "resolved",
      commit: COMMIT,
      regressedAt: null,
    });
    await expect(
      TestResolution.query().where({ testId: test.id }).resultSize(),
    ).resolves.toBe(1);
  });

  test("resolving a resolved test keeps one entry and its resolver, and follows it", async ({
    user,
    account,
    test,
    testId,
    token,
  }) => {
    const teammate = await factory.User.create();
    await factory.UserAccount.create({ userId: teammate.id });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: teammate.id,
      userLevel: "member",
    });
    const teammateToken = await createScopedPatToken({
      user: teammate,
      account,
      token: `arp_${"t".repeat(36)}`,
    });
    const resolve = (bearer: string) =>
      request(app)
        .post(`/projects/acme/web/tests/${testId}/resolve`)
        .set("Authorization", `Bearer ${bearer}`)
        .expect(200);

    // A double click.
    await Promise.all([resolve(token), resolve(token)]);
    await resolve(teammateToken);

    const [resolution, trails, subscription] = await Promise.all([
      TestResolution.query().findOne({ testId: test.id }),
      AuditTrail.query().where({ testId: test.id }),
      TestNotificationSubscription.query().findOne({
        testId: test.id,
        userId: teammate.id,
      }),
    ]);
    expect(resolution?.resolvedById).toBe(user.id);
    expect(trails.map((trail) => trail.action)).toEqual(["test.resolved"]);
    expect(subscription?.isSubscribed()).toBe(true);
  });

  test("rejects a commit that is not a full SHA", async ({ testId, token }) => {
    await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .send({ commit: "abc1234" })
      .expect(400);
  });

  test("unresolves a test", async ({ test, testId, token }) => {
    await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const res = await request(app)
      .post(`/projects/acme/web/tests/${testId}/unresolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body).toMatchObject({ status: "unresolved", resolvedAt: null });
    await expect(
      TestResolution.query().where({ testId: test.id }).resultSize(),
    ).resolves.toBe(0);
    const trails = await AuditTrail.query()
      .where({ testId: test.id })
      .orderBy("id");
    expect(trails.map((trail) => trail.action)).toEqual([
      "test.resolved",
      "test.unresolved",
    ]);
  });

  test("returns the resolution with the test", async ({ testId, token }) => {
    await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .send({ commit: COMMIT })
      .expect(200);

    const res = await request(app)
      .get(`/projects/acme/web/tests/${testId}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.resolution).toMatchObject({
      status: "resolved",
      commit: COMMIT,
    });
  });

  test("403s to a user who can view the project but not review it", async ({
    account,
    project,
    testId,
  }) => {
    const viewer = await factory.User.create();
    await factory.UserAccount.create({ userId: viewer.id });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: viewer.id,
      userLevel: "contributor",
    });
    await factory.ProjectUser.create({
      projectId: project.id,
      userId: viewer.id,
      userLevel: "viewer",
    });
    const token = await createScopedPatToken({
      user: viewer,
      account,
      token: `arp_${"v".repeat(36)}`,
    });

    await request(app)
      .post(`/projects/acme/web/tests/${testId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
    await request(app)
      .post(`/projects/acme/web/tests/${testId}/unresolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  test("404s for a test of another project", async ({ token }) => {
    const other = await factory.Project.create({ name: "other" });
    const otherTest = await factory.Test.create({ projectId: other.id });
    const foreignId = formatTestId({
      projectName: "web",
      testId: otherTest.id,
    });

    await request(app)
      .post(`/projects/acme/web/tests/${foreignId}/resolve`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
  });
});
