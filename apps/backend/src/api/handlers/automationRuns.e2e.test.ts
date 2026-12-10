import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  Account,
  AutomationRule,
  Project,
  User,
  UserAccessTokenScope,
  type TeamUser,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import { listAutomationRuleRuns } from "./automationRuns";

const app = createTestHandlerApp(listAutomationRuleRuns);

const test = base.extend<{
  level: TeamUser["userLevel"];
  user: User;
  account: Account;
  project: Project;
  rule: AutomationRule;
  /** A personal API key of `user`, at `level` in the team. */
  token: string;
}>({
  level: "owner",
  user: async ({}, use) => {
    await setupDatabase();
    await use(await factory.User.create());
  },
  account: async ({ user, level }, use) => {
    const account = await factory.TeamAccount.create({ slug: "acme" });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: user.id,
      userLevel: level,
    });
    await use(account);
  },
  project: async ({ account }, use) => {
    await use(
      await factory.Project.create({ name: "web", accountId: account.id }),
    );
  },
  rule: async ({ project }, use) => {
    await use(await factory.AutomationRule.create({ projectId: project.id }));
  },
  token: async ({ user, account }, use) => {
    const token = `arp_${"b".repeat(36)}`;
    const userAccessToken = await factory.UserAccessToken.create({
      userId: user.id,
      token: hashToken(token),
    });
    await UserAccessTokenScope.query().insert({
      userAccessTokenId: userAccessToken.id,
      accountId: account.id,
    });
    await use(token);
  },
});

beforeAll(() => {
  z.globalRegistry.clear();
});

function listRuns(token: string, ruleId: string) {
  return request(app)
    .get(`/projects/acme/web/automation-rules/${ruleId}/runs`)
    .set("Authorization", `Bearer ${token}`);
}

describe("listAutomationRuleRuns", () => {
  test("lists the runs, the latest first, with what each action did", async ({
    project,
    rule,
    token,
  }) => {
    const build = await factory.Build.create({ projectId: project.id });
    const failed = await factory.AutomationRun.create({
      automationRuleId: rule.id,
      buildId: build.id,
      visitedNodeIds: ["action-1"],
    });
    await factory.AutomationActionRun.create({
      automationRunId: failed.id,
      stepId: "action-1",
      jobStatus: "complete",
      conclusion: "failed",
      failureReason: "Slack channel archived 1234",
      completedAt: new Date().toISOString(),
    });
    const waitUntil = new Date(Date.now() + 3_600_000).toISOString();
    const waiting = await factory.AutomationRun.create({
      automationRuleId: rule.id,
      buildId: build.id,
      visitedNodeIds: ["delay"],
      waitStepId: "delay",
      waitUntil,
    });

    const res = await listRuns(token, rule.id).expect(200);

    expect(res.body.pageInfo).toEqual({ total: 2, page: 1, perPage: 30 });
    expect(res.body.results).toEqual([
      expect.objectContaining({
        id: waiting.id,
        event: "build.completed",
        status: "waiting",
        buildNumber: build.number,
        visitedNodeIds: ["delay"],
        waitStepId: "delay",
        waitUntil,
        cancelReason: null,
        actionRuns: [],
      }),
      expect.objectContaining({
        id: failed.id,
        status: "failed",
        actionRuns: [
          expect.objectContaining({
            stepId: "action-1",
            action: "sendSlackMessage",
            status: "failed",
            failureReason: "Slack channel archived 1234",
          }),
        ],
      }),
    ]);
  });

  test("404s on a rule of another project", async ({ account, token }) => {
    const other = await factory.Project.create({ accountId: account.id });
    const rule = await factory.AutomationRule.create({ projectId: other.id });

    await listRuns(token, rule.id).expect(404);
  });
});

describe("listAutomationRuleRuns for a contributor", () => {
  test.scoped({ level: "contributor" });

  test("403s without administrator access to the project", async ({
    rule,
    token,
  }) => {
    await factory.AutomationRun.create({ automationRuleId: rule.id });

    await listRuns(token, rule.id).expect(403);
  });
});
