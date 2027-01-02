import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  UserAccessTokenScope,
  type Account,
  type TeamUser,
  type User,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import { countTestMinutes, createAnalyzedTestRun } from "@/test-report/testing";

import { createTestHandlerApp } from "../test-util";
import { getAccountTestMinutes } from "./getAccountTestMinutes";

const app = createTestHandlerApp(getAccountTestMinutes);

const MINUTE = 60_000;

const test = base.extend<{ account: Account }>({
  account: [
    async ({}, use) => {
      await setupDatabase();
      const [account, plan, subscriber] = await Promise.all([
        factory.TeamAccount.create({ slug: "acme" }),
        factory.Plan.create({ usageBased: true }),
        factory.User.create(),
      ]);
      await factory.Subscription.create({
        accountId: account.id,
        planId: plan.id,
        currency: "usd",
        provider: "stripe",
        stripeSubscriptionId: "sub_test_minutes",
        subscriberId: subscriber.id,
        includedTestMinutes: 100,
        additionalTestMinutePrice: 0.5,
      });
      await use(account);
    },
    { auto: true },
  ],
});

/** A token of a team member. */
async function createToken(
  account: Account,
  userLevel: TeamUser["userLevel"],
): Promise<{ user: User; token: string }> {
  const user = await factory.User.create();
  await factory.UserAccount.create({ userId: user.id });
  invariant(account.teamId, "A team account has a team");
  await factory.TeamUser.create({
    teamId: account.teamId,
    userId: user.id,
    userLevel,
  });
  const token = `arp_${"e".repeat(36)}`;
  const accessToken = await factory.UserAccessToken.create({
    userId: user.id,
    token: hashToken(token),
  });
  await UserAccessTokenScope.query().insert({
    userAccessTokenId: accessToken.id,
    accountId: account.id,
  });
  return { user, token };
}

function getTestMinutes(token: string) {
  return request(app)
    .get("/accounts/acme/test-minutes")
    .set("Authorization", `Bearer ${token}`);
}

describe("getAccountTestMinutes", () => {
  beforeAll(() => {
    z.globalRegistry.clear();
  });

  test("splits the minutes by suite, and says why some are free", async ({
    account,
  }) => {
    const { token } = await createToken(account, "owner");
    const [web, deleted] = await Promise.all([
      factory.Project.create({ accountId: account.id, name: "web" }),
      factory.Project.create({
        accountId: account.id,
        name: "deleted",
        deletedAt: new Date().toISOString(),
      }),
    ]);
    await countTestMinutes({
      projectId: web.id,
      suite: "playwright",
      minutes: 110,
    });
    await countTestMinutes({
      projectId: deleted.id,
      suite: "playwright",
      minutes: 10,
    });
    // Two shards each, of the same duration.
    const createFreeRun = (
      values: Partial<Parameters<typeof createAnalyzedTestRun>[0]>,
    ) =>
      createAnalyzedTestRun({
        projectId: web.id,
        name: "playwright",
        durationMs: 2 * MINUTE,
        ...values,
      });
    await createFreeRun({ billingVerdict: "first_runs" });
    await createFreeRun({ billingVerdict: "first_runs" });
    await createFreeRun({ name: "vitest", billingVerdict: "low_gain" });
    await createFreeRun({ name: "vitest", billingVerdict: "not_balanced" });
    // Counted above, and a run from before counting started.
    await createFreeRun({ billingVerdict: "billable" });
    await createFreeRun({ billingVerdict: null });

    const res = await getTestMinutes(token).expect(200);

    expect(res.body).toEqual({
      periodStartDate: expect.any(String),
      periodEndDate: expect.any(String),
      testMinutes: 120,
      includedTestMinutes: 100,
      additionalTestMinutesCost: 10,
      limitedBy: null,
      suites: [
        {
          project: { id: web.id, name: "web" },
          suite: "playwright",
          testMinutes: 110,
          freeTestMinutes: [{ reason: "first_runs", testMinutes: 8 }],
        },
        {
          project: null,
          suite: null,
          testMinutes: 10,
          freeTestMinutes: [],
        },
        {
          project: { id: web.id, name: "web" },
          suite: "vitest",
          testMinutes: 0,
          freeTestMinutes: [
            { reason: "not_balanced", testMinutes: 4 },
            { reason: "low_gain", testMinutes: 4 },
          ],
        },
      ],
    });
  });

  test("names no project a contributor can't see", async ({ account }) => {
    const { user, token } = await createToken(account, "contributor");
    const [visible, hidden] = await Promise.all([
      factory.Project.create({
        accountId: account.id,
        name: "visible",
        private: true,
      }),
      factory.Project.create({
        accountId: account.id,
        name: "hidden",
        private: true,
      }),
    ]);
    await factory.ProjectUser.create({
      projectId: visible.id,
      userId: user.id,
      userLevel: "viewer",
    });
    await countTestMinutes({ projectId: visible.id, minutes: 5 });
    await countTestMinutes({ projectId: hidden.id, minutes: 7 });

    const res = await getTestMinutes(token).expect(200);

    expect(res.body).toMatchObject({
      testMinutes: 12,
      suites: [
        { project: null, suite: null, testMinutes: 7 },
        { project: { name: "visible" }, suite: "playwright", testMinutes: 5 },
      ],
    });
  });
});
