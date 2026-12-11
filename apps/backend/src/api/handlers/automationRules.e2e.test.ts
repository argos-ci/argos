import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, describe, expect, vi } from "vitest";
import z from "zod";

import { automationEmailConfirmationJob } from "@/automation/actions/sendEmail/confirmation-job";
import {
  Account,
  AutomationEmailSubscription,
  AutomationRule,
  DiscordWebhook,
  Project,
  User,
  UserAccessTokenScope,
  WebhookProject,
} from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import * as emailTemplate from "@/email/send-email-template";
import logger from "@/logger";

import { createTestHandlerApp } from "../test-util";
import { resendAutomationEmailConfirmationHandler } from "./automationActions";
import {
  activateAutomationRule,
  createAutomationRule,
  deactivateAutomationRule,
  deleteAutomationRule,
  getAutomationRule,
  listAutomationRules,
  updateAutomationRule,
} from "./automationRules";

const app = createTestHandlerApp(
  listAutomationRules,
  getAutomationRule,
  createAutomationRule,
  updateAutomationRule,
  deactivateAutomationRule,
  activateAutomationRule,
  deleteAutomationRule,
  resendAutomationEmailConfirmationHandler,
);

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
  webhook: DiscordWebhook;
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
    const project = await factory.Project.create({
      name: "web",
      accountId: account.id,
    });
    await use(project);
  },
  webhook: async ({ account }, use) => {
    const webhook = await factory.DiscordWebhook.create({
      accountId: account.id,
    });
    await use(webhook);
  },
  // `project` is a dependency, not a value used here: vitest fixtures are
  // lazy, and every route below is project-scoped, so taking a token must
  // bring the project into existence too.
  token: async ({ user, account, project: _project }, use) => {
    await use(
      await createScopedPatToken({
        user,
        account,
        token: `arp_${"e".repeat(36)}`,
      }),
    );
  },
});

/** A valid rule body targeting the fixture's Discord webhook. */
function ruleBody(webhook: DiscordWebhook, overrides: object = {}) {
  return {
    name: "Notify on failures",
    events: ["build.completed"],
    conditions: [{ type: "build-conclusion", value: "changes-detected" }],
    actions: [
      { type: "sendDiscordMessage", payload: { webhookId: webhook.id } },
    ],
    ...overrides,
  };
}

beforeAll(() => {
  z.globalRegistry.clear();
});

describe("createAutomationRule", () => {
  test("creates a rule", async ({ project, webhook, token }) => {
    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);

    expect(res.body).toMatchObject({
      name: "Notify on failures",
      active: true,
      linear: true,
      events: ["build.completed"],
      conditions: [{ type: "build-conclusion", value: "changes-detected" }],
    });
    // The action's target is resolved and stored, not echoed back as input.
    expect(res.body.actions).toEqual([
      {
        action: "sendDiscordMessage",
        actionPayload: { webhookId: webhook.id },
      },
    ]);

    const rule = await AutomationRule.query().findById(res.body.id);
    expect(rule?.projectId).toBe(project.id);
  });

  test("400s on an unknown event", async ({ webhook, token }) => {
    await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook, { events: ["build.exploded"] }))
      .expect(400);
  });

  test("400s on an empty action list", async ({ token }) => {
    await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Nothing to do",
        events: ["build.completed"],
        conditions: [],
        actions: [],
      })
      .expect(400);
  });

  test("400s on a malformed condition", async ({ webhook, token }) => {
    await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook, { conditions: [{ type: "phase-of-the-moon" }] }))
      .expect(400);
  });

  test("refuses a webhook from another account", async ({ token }) => {
    const otherAccount = await factory.TeamAccount.create({ slug: "other" });
    const otherWebhook = await factory.DiscordWebhook.create({
      accountId: otherAccount.id,
    });

    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(otherWebhook))
      .expect(400);

    expect(res.body.error).toMatch(/channel not found/i);
  });

  test.for(["sendDiscordMessage", "sendMsTeamsMessage"])(
    "400s on a malformed %s webhook id",
    async (type, { webhook, token }) => {
      const res = await request(app)
        .post("/projects/acme/web/automation-rules")
        .set("Authorization", `Bearer ${token}`)
        .send(
          ruleBody(webhook, {
            actions: [{ type, payload: { webhookId: "1 or 1=1" } }],
          }),
        )
        .expect(400);

      expect(res.body.error).toMatch(/channel not found/i);
    },
  );

  test("stores the reviewers a rule asks", async ({ user, webhook, token }) => {
    const account = await Account.query().findOne({ userId: user.id });
    invariant(account, "The fixture user has no account");

    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(
        ruleBody(webhook, {
          actions: [
            {
              type: "requestReview",
              payload: { userIds: [account.id, account.id] },
            },
          ],
        }),
      )
      .expect(201);

    expect(res.body.actions).toEqual([
      { action: "requestReview", actionPayload: { userIds: [account.id] } },
    ]);
  });

  test.for([
    ["someone outside the project", null],
    ["a malformed id", "not-an-id"],
  ] as const)(
    "refuses %s as a reviewer",
    async ([, id], { webhook, token }) => {
      const outsider = await factory.UserAccount.create({
        userId: (await factory.User.create()).id,
      });

      const res = await request(app)
        .post("/projects/acme/web/automation-rules")
        .set("Authorization", `Bearer ${token}`)
        .send(
          ruleBody(webhook, {
            actions: [
              {
                type: "requestReview",
                payload: { userIds: [id ?? outsider.id] },
              },
            ],
          }),
        )
        .expect(400);

      expect(res.body.error).toBe("Reviewers must be members of the project.");
    },
  );

  describe("sending an email", () => {
    function postRule(token: string, webhook: DiscordWebhook, payload: object) {
      return request(app)
        .post("/projects/acme/web/automation-rules")
        .set("Authorization", `Bearer ${token}`)
        .send(ruleBody(webhook, { actions: [{ type: "sendEmail", payload }] }));
    }

    test("stores the members it emails and the note", async ({
      user,
      webhook,
      token,
    }) => {
      const account = await Account.query().findOne({ userId: user.id });
      invariant(account, "The fixture user has no account");

      const res = await postRule(token, webhook, {
        userIds: [account.id, account.id],
        note: "  Check the header.  ",
      }).expect(201);

      expect(res.body.actions).toEqual([
        {
          action: "sendEmail",
          actionPayload: {
            userIds: [account.id],
            emails: [],
            note: "Check the header.",
          },
        },
      ]);
    });

    test("refuses someone outside the project", async ({ webhook, token }) => {
      const outsider = await factory.UserAccount.create({
        userId: (await factory.User.create()).id,
      });

      const res = await postRule(token, webhook, {
        userIds: [outsider.id],
      }).expect(400);

      expect(res.body.error).toBe("Recipients must be members of the project.");
    });

    test("asks each new address to confirm, once", async ({
      webhook,
      token,
    }) => {
      const push = vi
        .spyOn(automationEmailConfirmationJob, "push")
        .mockResolvedValue();
      // Emails are already inert in tests (no Resend key); spy on the sender
      // only to assert what would have been sent.
      const sendEmailTemplate = vi
        .spyOn(emailTemplate, "sendEmailTemplate")
        .mockResolvedValue(undefined);

      const res = await postRule(token, webhook, {
        userIds: [],
        emails: [" Design@Agency.dev", "design@agency.dev"],
      }).expect(201);
      await postRule(token, webhook, {
        userIds: [],
        emails: ["design@agency.dev"],
      }).expect(201);

      expect(res.body.actions[0].actionPayload.emails).toEqual([
        "design@agency.dev",
      ]);
      const [subscription, ...others] =
        await AutomationEmailSubscription.query();
      invariant(subscription, "No address was saved");
      expect(others).toEqual([]);
      expect(subscription.status).toBe("pending");
      expect(push.mock.calls).toEqual([[subscription.id]]);

      await automationEmailConfirmationJob.run(subscription.id, { logger });
      expect(sendEmailTemplate).toHaveBeenCalledTimes(1);
      expect(sendEmailTemplate.mock.calls[0]?.[0]).toMatchObject({
        template: "automation_email_confirmation",
        to: ["design@agency.dev"],
        data: { accountSlug: "acme", projectName: "web" },
      });
      push.mockRestore();
      sendEmailTemplate.mockRestore();
    });

    test("sends an address one confirmation a day, across Argos", async ({
      webhook,
      token,
    }) => {
      const push = vi
        .spyOn(automationEmailConfirmationJob, "push")
        .mockResolvedValue();
      const sendEmailTemplate = vi
        .spyOn(emailTemplate, "sendEmailTemplate")
        .mockResolvedValue(undefined);
      // Another team added the address an hour ago.
      await factory.AutomationEmailSubscription.create({
        email: "design@agency.dev",
        confirmationSentAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      });

      await postRule(token, webhook, {
        userIds: [],
        emails: ["design@agency.dev"],
      }).expect(201);
      const [id] = push.mock.calls.flat();
      invariant(id, "No confirmation was asked");
      await automationEmailConfirmationJob.run(id, { logger });

      expect(sendEmailTemplate).not.toHaveBeenCalled();
      const subscription = await AutomationEmailSubscription.query()
        .findById(id)
        .throwIfNotFound();
      expect(subscription).toMatchObject({
        status: "pending",
        confirmationSentAt: null,
      });

      // A resend waits for the day to pass.
      const resend = () =>
        request(app)
          .post("/projects/acme/web/automation-actions/email-confirmations")
          .set("Authorization", `Bearer ${token}`)
          .send({ email: "design@agency.dev" });
      const refused = await resend().expect(400);
      expect(refused.body.error).toBe(
        "Argos sends an address one confirmation email a day. Try again tomorrow.",
      );
      await AutomationEmailSubscription.query()
        .whereNot("id", id)
        .patch({
          confirmationSentAt: new Date(
            Date.now() - 2 * 24 * 60 * 60 * 1000,
          ).toISOString(),
        });
      const resent = await resend().expect(200);
      expect(resent.body).toEqual({
        email: "design@agency.dev",
        status: "pending",
      });
      expect(push).toHaveBeenLastCalledWith(id);
      push.mockRestore();
      sendEmailTemplate.mockRestore();
    });

    test("limits the confirmation emails a project sends in a day", async ({
      project,
      webhook,
      token,
    }) => {
      await factory.AutomationEmailSubscription.createMany(20, {
        projectId: project.id,
      });

      const res = await postRule(token, webhook, {
        userIds: [],
        emails: ["one-more@example.com"],
      }).expect(400);

      expect(res.body.error).toBe(
        "A project sends up to 20 confirmation emails a day. Remove some addresses, or add them tomorrow.",
      );
    });
  });

  describe("calling a webhook", () => {
    function postRule(
      token: string,
      webhook: DiscordWebhook,
      webhookId: string,
    ) {
      return request(app)
        .post("/projects/acme/web/automation-rules")
        .set("Authorization", `Bearer ${token}`)
        .send(
          ruleBody(webhook, {
            actions: [{ type: "callWebhook", payload: { webhookId } }],
          }),
        );
    }

    test("stores one of the account's webhooks covering the project", async ({
      account,
      webhook,
      token,
    }) => {
      const target = await factory.Webhook.create({
        accountId: account.id,
        events: [],
        allProjects: true,
      });

      const res = await postRule(token, webhook, target.id).expect(201);

      expect(res.body.actions).toEqual([
        { action: "callWebhook", actionPayload: { webhookId: target.id } },
      ]);
    });

    test("refuses a webhook not covering the project", async ({
      account,
      webhook,
      token,
    }) => {
      const [otherAccount, otherProject] = await Promise.all([
        factory.TeamAccount.create({ slug: "other" }),
        factory.Project.create({ accountId: account.id, name: "docs" }),
      ]);
      const [ofOtherAccount, ofOtherProject] = await Promise.all([
        factory.Webhook.create({
          accountId: otherAccount.id,
          allProjects: true,
        }),
        factory.Webhook.create({ accountId: account.id, allProjects: false }),
      ]);
      await WebhookProject.query().insert({
        webhookId: ofOtherProject.id,
        projectId: otherProject.id,
      });

      for (const target of [ofOtherAccount, ofOtherProject]) {
        const res = await postRule(token, webhook, target.id).expect(400);
        expect(res.body.error).toBe(
          "This webhook doesn't exist or doesn't cover the project. Choose another one.",
        );
      }
    });
  });

  test("403s when the user is not a project admin", async ({
    account,
    project,
    webhook,
  }) => {
    const contributor = await factory.User.create();
    await factory.UserAccount.create({ userId: contributor.id });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: contributor.id,
      userLevel: "contributor",
    });
    const token = await createScopedPatToken({
      user: contributor,
      account,
      token: `arp_${"f".repeat(36)}`,
    });

    await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(403);

    expect(
      await AutomationRule.query()
        .where({ projectId: project.id })
        .resultSize(),
    ).toBe(0);
  });
});

describe("listAutomationRules / getAutomationRule", () => {
  test("lists and reads back a rule", async ({ webhook, token }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);

    const list = await request(app)
      .get("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(list.body.pageInfo.total).toBe(1);

    const one = await request(app)
      .get(`/projects/acme/web/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(one.body.id).toBe(created.body.id);
  });

  test("404s on a non-numeric rule id", async ({ token }) => {
    // The id column is a bigint: without a guard this reaches Postgres and
    // comes back as a 500 carrying the query text.
    const res = await request(app)
      .get("/projects/acme/web/automation-rules/not-a-number")
      .set("Authorization", `Bearer ${token}`)
      .expect(404);

    expect(res.body.error).toBe("Automation rule not found.");
  });

  test("404s for a rule belonging to another project", async ({
    account,
    webhook,
    token,
  }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);
    await factory.Project.create({ name: "other", accountId: account.id });

    // The rule exists and the caller administers both projects, but it is not
    // this project's rule.
    await request(app)
      .get(`/projects/acme/other/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
  });

  test("filters by active", async ({ webhook, token }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);
    await request(app)
      .post(`/projects/acme/web/automation-rules/${created.body.id}/deactivate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const active = await request(app)
      .get("/projects/acme/web/automation-rules?active=true")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(active.body.results).toHaveLength(0);

    const inactive = await request(app)
      .get("/projects/acme/web/automation-rules?active=false")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(inactive.body.results).toHaveLength(1);
  });
});

describe("pausing, resuming and deleting", () => {
  async function createRule(token: string, webhook: DiscordWebhook) {
    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);
    return res.body.id as string;
  }

  test("pauses a rule, then resumes it", async ({ webhook, token }) => {
    const id = await createRule(token, webhook);
    const paused = await request(app)
      .post(`/projects/acme/web/automation-rules/${id}/deactivate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(paused.body.active).toBe(false);

    const resumed = await request(app)
      .post(`/projects/acme/web/automation-rules/${id}/activate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(resumed.body.active).toBe(true);
  });

  test("deletes a rule", async ({ webhook, token }) => {
    const id = await createRule(token, webhook);
    await request(app)
      .delete(`/projects/acme/web/automation-rules/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(204);

    await request(app)
      .get(`/projects/acme/web/automation-rules/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(404);
    const list = await request(app)
      .get("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(list.body.results).toEqual([]);
  });

  test("refuses a rule over the project's 100 active ones", async ({
    project,
    webhook,
    token,
  }) => {
    await factory.AutomationRule.createMany(100, { projectId: project.id });
    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(400);
    expect(res.body.error).toBe(
      "A project runs up to 100 automations. Pause or delete one first.",
    );
  });
});

describe("updateAutomationRule", () => {
  test("replaces the definition", async ({ webhook, token }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);

    const res = await request(app)
      .put(`/projects/acme/web/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(
        ruleBody(webhook, {
          name: "Notify on review",
          events: ["build.reviewed"],
          conditions: [],
        }),
      )
      .expect(200);

    expect(res.body).toMatchObject({
      name: "Notify on review",
      events: ["build.reviewed"],
      conditions: [],
    });
  });

  test("keeps a deactivated rule deactivated", async ({ webhook, token }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);
    await request(app)
      .post(`/projects/acme/web/automation-rules/${created.body.id}/deactivate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    const res = await request(app)
      .put(`/projects/acme/web/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook, { name: "Notify on review" }))
      .expect(200);

    expect(res.body).toMatchObject({ name: "Notify on review", active: false });
  });
});

describe("updateAutomationRule with branches", () => {
  test("refuses to replace a rule with branches", async ({
    project,
    webhook,
    token,
  }) => {
    const discord = {
      action: "sendDiscordMessage" as const,
      actionPayload: { webhookId: webhook.id },
    };
    const rule = await factory.AutomationRule.create({
      projectId: project.id,
      graph: {
        version: 1,
        trigger: {
          events: ["build.completed"],
          when: { match: "all", conditions: [] },
        },
        steps: [
          {
            id: "branch",
            type: "branch",
            paths: [
              {
                id: "changes",
                name: "Changes",
                when: {
                  match: "all",
                  conditions: [
                    { type: "build-conclusion", value: "changes-detected" },
                  ],
                },
                steps: [{ id: "discord", type: "action", action: discord }],
              },
            ],
            otherwise: { id: "otherwise", steps: [] },
          },
        ],
      },
    });

    const read = await request(app)
      .get(`/projects/acme/web/automation-rules/${rule.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    // The flat fields cannot say which path runs: the flag says so.
    expect(read.body).toMatchObject({ linear: false, actions: [discord] });

    await request(app)
      .put(`/projects/acme/web/automation-rules/${rule.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(409);

    const stored = await rule.$query();
    expect(stored.graph).toEqual(rule.graph);
  });
});

describe("rules as graphs", () => {
  function branchedGraph(webhook: DiscordWebhook, pathName = "Changes") {
    return {
      version: 1,
      trigger: {
        events: ["build.completed"],
        when: { match: "all", conditions: [] },
      },
      steps: [
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "changes",
              name: pathName,
              when: {
                match: "all",
                conditions: [
                  { type: "build-conclusion", value: "changes-detected" },
                ],
              },
              steps: [
                {
                  id: "discord",
                  type: "action",
                  action: {
                    type: "sendDiscordMessage",
                    payload: { webhookId: webhook.id },
                  },
                },
              ],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    };
  }

  test("creates a rule from its graph and reads it back", async ({
    webhook,
    token,
  }) => {
    const graph = branchedGraph(webhook);
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Notify on changes", graph })
      .expect(201);
    expect(created.body).toMatchObject({ linear: false, graph });

    const read = await request(app)
      .get(`/projects/acme/web/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(read.body.graph).toEqual(graph);
  });

  test("replaces a rule with branches from its graph", async ({
    webhook,
    token,
  }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Notify on changes", graph: branchedGraph(webhook) })
      .expect(201);

    const graph = branchedGraph(webhook, "Visual changes");
    const res = await request(app)
      .put(`/projects/acme/web/automation-rules/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Notify on changes", graph })
      .expect(200);
    expect(res.body.graph).toEqual(graph);
  });

  test.for([
    [
      "a graph sent with events",
      { events: ["build.completed"] },
      true,
      ["graph is not allowed with `events`, `conditions` or `actions`"],
    ],
    [
      "neither a graph nor events and actions",
      {},
      false,
      [
        "events is required without `graph`",
        "actions is required without `graph`",
      ],
    ],
  ] as const)(
    "400s on %s",
    async ([, fields, withGraph, messages], { webhook, token }) => {
      const res = await request(app)
        .post("/projects/acme/web/automation-rules")
        .set("Authorization", `Bearer ${token}`)
        .send({
          name: "Notify on changes",
          ...(withGraph && { graph: branchedGraph(webhook) }),
          ...fields,
        })
        .expect(400);
      expect(res.body.details).toEqual(
        messages.map((message) => ({ message })),
      );
    },
  );
});

describe("a Schedule rule", () => {
  test("runs at its next time until deactivated", async ({
    webhook,
    token,
  }) => {
    const graph = {
      version: 1,
      trigger: {
        events: ["schedule"],
        when: { match: "all", conditions: [] },
        schedule: {
          frequency: "weekly",
          day: "monday",
          time: "09:00",
          timeZone: "Europe/Paris",
        },
      },
      steps: [
        {
          id: "post",
          type: "action",
          action: {
            type: "sendDiscordMessage",
            payload: { webhookId: webhook.id },
          },
        },
      ],
    };
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Weekly summary", graph })
      .expect(201);
    expect(created.body).toMatchObject({ linear: false, graph });
    const rule = await AutomationRule.query().findById(created.body.id);
    invariant(rule, "The rule was not created");
    expect(rule.nextScheduledAt).not.toBeNull();

    await request(app)
      .post(`/projects/acme/web/automation-rules/${created.body.id}/deactivate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect((await rule.$query()).nextScheduledAt).toBeNull();
  });

  test("400s on a schedule event without its time", async ({
    webhook,
    token,
  }) => {
    const res = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook, { events: ["schedule"], conditions: [] }))
      .expect(400);
    expect(res.body.error).toBe("Choose when it runs");
  });
});

describe("deactivateAutomationRule", () => {
  test("deactivates without deleting", async ({ webhook, token }) => {
    const created = await request(app)
      .post("/projects/acme/web/automation-rules")
      .set("Authorization", `Bearer ${token}`)
      .send(ruleBody(webhook))
      .expect(201);

    const res = await request(app)
      .post(`/projects/acme/web/automation-rules/${created.body.id}/deactivate`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);

    expect(res.body.active).toBe(false);
    const rule = await AutomationRule.query().findById(created.body.id);
    invariant(rule, "the rule is kept for its run history");
    expect(rule.active).toBe(false);
  });
});
