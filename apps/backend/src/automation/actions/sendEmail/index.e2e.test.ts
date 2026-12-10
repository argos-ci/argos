import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect, vi } from "vitest";

import {
  NotificationWorkflow,
  NotificationWorkflowRecipient,
  type Account,
  type Build,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import * as emailTemplate from "@/email/send-email-template";

import { automationAction } from ".";

async function createUserAccount() {
  const user = await factory.User.create();
  return factory.UserAccount.create({ userId: user.id });
}

const test = base.extend<{
  member: Account;
  outsider: Account;
  build: Build;
}>({
  member: async ({}, use) => {
    await setupDatabase();
    await use(await createUserAccount());
  },
  outsider: async ({ member: _member }, use) => use(await createUserAccount()),
  build: async ({ member }, use) => {
    const team = await factory.TeamAccount.create({ slug: "acme" });
    invariant(team.teamId && member.userId);
    await factory.TeamUser.create({
      teamId: team.teamId,
      userId: member.userId,
      userLevel: "member",
    });
    const project = await factory.Project.create({
      accountId: team.id,
      name: "web",
    });
    await use(await factory.Build.create({ projectId: project.id }));
  },
});

// Emails are already inert in tests (no Resend key); spy on the sender only to
// assert what would have been sent.
const sendEmailTemplate = vi
  .spyOn(emailTemplate, "sendEmailTemplate")
  .mockResolvedValue(undefined);

/** Run the action of a rule named "Email design" on the build. */
async function sendEmail(
  build: Build,
  userIds: string[],
  emails: string[] = [],
) {
  const automationRule = await factory.AutomationRule.create({
    projectId: build.projectId,
    name: "Email design",
  });
  const automationRun = await factory.AutomationRun.create({
    automationRuleId: automationRule.id,
    buildId: build.id,
  });
  const payload = { userIds, emails, note: "Check the header." };
  const automationActionRun = await factory.AutomationActionRun.create({
    automationRunId: automationRun.id,
    action: "sendEmail",
    actionPayload: payload,
  });
  await automationAction.process({ payload, ctx: { automationActionRun } });
}

describe("sendEmail", () => {
  test("emails the members a summary of the build, in the rule's name", async ({
    member,
    outsider,
    build,
  }) => {
    await sendEmail(build, [member.id, outsider.id]);

    const workflow = await NotificationWorkflow.query().findOne({
      type: "automation_email",
    });
    invariant(workflow, "No email was sent");
    expect(workflow.data).toMatchObject({
      accountSlug: "acme",
      projectName: "web",
      buildNumber: build.number,
      automationRuleName: "Email design",
      note: "Check the header.",
    });
    const recipients = await NotificationWorkflowRecipient.query().where({
      workflowId: workflow.id,
    });
    expect(recipients.map((recipient) => recipient.userId)).toEqual([
      member.userId,
    ]);
  });

  test("fails when no recipient is a member anymore", async ({
    outsider,
    build,
  }) => {
    await expect(sendEmail(build, [outsider.id])).rejects.toThrow(
      "None of the recipients can get this email",
    );

    expect(await NotificationWorkflow.query()).toEqual([]);
  });

  test("emails the other addresses that confirmed, and only them", async ({
    build,
  }) => {
    sendEmailTemplate.mockClear();
    const now = new Date().toISOString();
    const [confirmed] = await factory.AutomationEmailSubscription.createMany(
      3,
      [
        { email: "confirmed@example.com", subscribedAt: now },
        { email: "pending@example.com" },
        { email: "gone@example.com", subscribedAt: now, unsubscribedAt: now },
      ].map((subscription) => ({
        ...subscription,
        projectId: build.projectId,
      })),
    );
    invariant(confirmed, "No subscription was created");

    await sendEmail(
      build,
      [],
      ["confirmed@example.com", "pending@example.com", "gone@example.com"],
    );

    expect(sendEmailTemplate).toHaveBeenCalledTimes(1);
    expect(sendEmailTemplate.mock.calls[0]?.[0]).toMatchObject({
      template: "automation_email",
      to: ["confirmed@example.com"],
      data: {
        automationRuleName: "Email design",
        unsubscribeUrl: expect.stringContaining(confirmed.secret),
      },
    });
    expect(await NotificationWorkflow.query()).toEqual([]);
  });

  test("fails when no address confirmed and no member is left", async ({
    build,
  }) => {
    sendEmailTemplate.mockClear();
    await factory.AutomationEmailSubscription.create({
      projectId: build.projectId,
      email: "pending@example.com",
    });

    await expect(sendEmail(build, [], ["pending@example.com"])).rejects.toThrow(
      "None of the recipients can get this email",
    );

    expect(sendEmailTemplate).not.toHaveBeenCalled();
  });
});
