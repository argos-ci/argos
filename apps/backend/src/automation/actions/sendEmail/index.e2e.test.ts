import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import {
  NotificationWorkflow,
  NotificationWorkflowRecipient,
  type Account,
  type Build,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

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

/** Run the action of a rule named "Email design" on the build. */
async function sendEmail(build: Build, userIds: string[]) {
  const automationRule = await factory.AutomationRule.create({
    projectId: build.projectId,
    name: "Email design",
  });
  const automationRun = await factory.AutomationRun.create({
    automationRuleId: automationRule.id,
    buildId: build.id,
  });
  const payload = { userIds, note: "Check the header." };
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
      "None of the recipients is a member of the project anymore",
    );

    expect(await NotificationWorkflow.query()).toEqual([]);
  });
});
