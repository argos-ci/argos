import { invariant } from "@argos/util/invariant";
import type * as Bolt from "@slack/bolt";
import request from "supertest";
import { test as base, beforeAll, describe, expect } from "vitest";
import z from "zod";

import {
  Account,
  NotificationWorkflow,
  Project,
  User,
  UserAccessTokenScope,
  WebhookProject,
  type TeamUser,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";

import { createTestHandlerApp } from "../test-util";
import {
  getAutomationActionTargetsHandler,
  testAutomationActionsHandler,
} from "./automationActions";

const app = createTestHandlerApp(
  getAutomationActionTargetsHandler,
  testAutomationActionsHandler,
);

const test = base.extend<{
  level: TeamUser["userLevel"];
  user: User;
  userAccount: Account;
  account: Account;
  project: Project;
  /** A personal API key of `user`, at `level` in the team. */
  token: string;
}>({
  level: "owner",
  user: async ({}, use) => {
    await setupDatabase();
    await use(await factory.User.create());
  },
  userAccount: async ({ user }, use) => {
    await use(await factory.UserAccount.create({ userId: user.id }));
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
  // Takes the project so it exists for the routes, all project-scoped.
  token: async ({ user, account, project: _project }, use) => {
    const token = `arp_${"a".repeat(36)}`;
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

function getTargets(token: string) {
  return request(app)
    .get("/projects/acme/web/automation-actions/targets")
    .set("Authorization", `Bearer ${token}`);
}

function postTest(token: string, body: object) {
  return request(app)
    .post("/projects/acme/web/automation-actions/test")
    .set("Authorization", `Bearer ${token}`)
    .send(body);
}

describe("getAutomationActionTargets", () => {
  test("lists what the project's actions can reach", async ({
    userAccount,
    account,
    project,
    token,
  }) => {
    const slackInstallation = await factory.SlackInstallation.create({
      teamName: "Acme",
      installation: {
        bot: { scopes: ["chat:write"] },
      } as unknown as Bolt.Installation,
    });
    await account.$query().patch({ slackInstallationId: slackInstallation.id });
    const otherProject = await factory.Project.create({
      accountId: account.id,
    });
    const [msTeams, discord, webhook, otherWebhook] = await Promise.all([
      factory.MsTeamsWebhook.create({ accountId: account.id, name: "QA" }),
      factory.DiscordWebhook.create({ accountId: account.id, name: "Ops" }),
      factory.Webhook.create({ accountId: account.id, allProjects: true }),
      factory.Webhook.create({ accountId: account.id, allProjects: false }),
      factory.AutomationEmailSubscription.create({
        projectId: project.id,
        email: "client@example.com",
      }),
    ]);
    await WebhookProject.query().insert({
      webhookId: otherWebhook.id,
      projectId: otherProject.id,
    });

    const res = await getTargets(token).expect(200);

    expect(res.body).toEqual({
      slack: { workspace: "Acme", upToDate: false },
      msTeamsChannels: [{ id: msTeams.id, name: "QA" }],
      discordChannels: [{ id: discord.id, name: "Ops" }],
      // The webhook covering only another project can't be called.
      webhooks: [{ id: webhook.id, url: webhook.url, events: webhook.events }],
      members: [expect.objectContaining({ id: userAccount.id })],
      emailAddresses: [{ email: "client@example.com", status: "pending" }],
    });
  });
});

describe("getAutomationActionTargets for a team member", () => {
  test.scoped({ level: "member" });

  test("hides the webhooks, which only account administrators see", async ({
    account,
    token,
  }) => {
    await factory.Webhook.create({ accountId: account.id });

    const res = await getTargets(token).expect(200);

    expect(res.body).toMatchObject({ slack: null, webhooks: null });
  });
});

describe("getAutomationActionTargets for a contributor", () => {
  test.scoped({ level: "contributor" });

  test("403s without administrator access to the project", async ({
    token,
  }) => {
    await getTargets(token).expect(403);
  });
});

describe("testAutomationActions", () => {
  test("emails the person testing only, about the latest build", async ({
    userAccount,
    account,
    project,
    token,
  }) => {
    const build = await factory.Build.create({ projectId: project.id });
    // The rule's recipients haven't asked for a test.
    const teammate = await factory.UserAccount.create();
    invariant(account.teamId && teammate.userId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: teammate.userId,
      userLevel: "member",
    });

    const res = await postTest(token, {
      event: "build.completed",
      actions: [
        {
          type: "sendEmail",
          payload: {
            userIds: [teammate.id],
            emails: ["design@agency.dev"],
          },
        },
      ],
    }).expect(200);

    expect(res.body).toEqual({
      event: "build.completed",
      buildNumber: build.number,
    });
    const workflows =
      await NotificationWorkflow.query().withGraphFetched("recipients");
    expect(workflows).toEqual([
      expect.objectContaining({
        type: "automation_email",
        data: expect.objectContaining({
          buildNumber: build.number,
          automationRuleName: null,
        }),
        recipients: [expect.objectContaining({ userId: userAccount.userId })],
      }),
    ]);
  });

  test("409s when the project has no build to send about", async ({
    userAccount,
    token,
  }) => {
    const res = await postTest(token, {
      event: "build.completed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    }).expect(409);

    expect(res.body.error).toBe(
      "This project has no build yet. Test this automation once CI uploads one.",
    );
  });

  test("400s on an action that can't be sent as a test", async ({
    userAccount,
    project,
    token,
  }) => {
    await factory.Build.create({ projectId: project.id });

    const res = await postTest(token, {
      event: "build.completed",
      actions: [
        { type: "requestReview", payload: { userIds: [userAccount.id] } },
      ],
    }).expect(400);

    expect(res.body.error).toBe(
      "Only Slack, Microsoft Teams, Discord and email actions can be sent as a test.",
    );
  });

  test("400s on an action that doesn't run on the event", async ({
    userAccount,
    token,
  }) => {
    const res = await postTest(token, {
      event: "test.regressed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    }).expect(400);

    expect(res.body.error).toBe(
      "This action doesn't run on Visual Test Regressed",
    );
  });
});

describe("testAutomationActions for a contributor", () => {
  test.scoped({ level: "contributor" });

  test("403s without administrator access, sending nothing", async ({
    userAccount,
    project,
    token,
  }) => {
    await factory.Build.create({ projectId: project.id });

    await postTest(token, {
      event: "build.completed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    }).expect(403);

    expect(await NotificationWorkflow.query().resultSize()).toBe(0);
  });
});
