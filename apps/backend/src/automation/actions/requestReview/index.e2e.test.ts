import { invariant } from "@argos/util/invariant";
import { pMemoizeClear } from "p-memoize";
import { test as base, describe, expect } from "vitest";

import {
  BuildRequestedReviewer,
  NotificationWorkflow,
  NotificationWorkflowRecipient,
  type Account,
  type Build,
  type User,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { getArgosBotUserId } from "@/util/argos-bot";

import { automationAction } from ".";

async function createUserAccount() {
  const user = await factory.User.create();
  return factory.UserAccount.create({ userId: user.id });
}

const test = base.extend<{
  bot: User;
  member: Account;
  outsider: Account;
  build: Build;
}>({
  bot: async ({}, use) => {
    await setupDatabase();
    pMemoizeClear(getArgosBotUserId);
    await use(
      await factory.User.create({
        email: "argos-bot@no-reply.argos-ci.com",
        type: "bot",
      }),
    );
  },
  member: async ({ bot: _bot }, use) => use(await createUserAccount()),
  outsider: async ({ bot: _bot }, use) => use(await createUserAccount()),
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

/** Run the action of a rule named "Ask design" on the build. */
async function requestReview(build: Build, userIds: string[]) {
  const automationRule = await factory.AutomationRule.create({
    projectId: build.projectId,
    name: "Ask design",
  });
  const automationRun = await factory.AutomationRun.create({
    automationRuleId: automationRule.id,
    buildId: build.id,
  });
  const automationActionRun = await factory.AutomationActionRun.create({
    automationRunId: automationRun.id,
    action: "requestReview",
    actionPayload: { userIds },
  });
  await automationAction.process({
    payload: { userIds },
    ctx: { automationActionRun },
  });
}

describe("requestReview", () => {
  test("asks the members, and emails them in the rule's name", async ({
    bot,
    member,
    outsider,
    build,
  }) => {
    await requestReview(build, [member.id, outsider.id]);

    const requested = await BuildRequestedReviewer.query().where({
      buildId: build.id,
    });
    expect(requested).toMatchObject([
      { userId: member.userId, requestedById: bot.id },
    ]);
    const workflow = await NotificationWorkflow.query().findOne({
      type: "review_requested",
    });
    expect(workflow?.data).toMatchObject({ automationRuleName: "Ask design" });
    invariant(workflow);
    const recipients = await NotificationWorkflowRecipient.query().where({
      workflowId: workflow.id,
    });
    expect(recipients.map((recipient) => recipient.userId)).toEqual([
      member.userId,
    ]);
  });

  test("fails when no reviewer is a member anymore", async ({
    outsider,
    build,
  }) => {
    await expect(requestReview(build, [outsider.id])).rejects.toThrow(
      "None of the reviewers is a member of the project",
    );

    const requested = await BuildRequestedReviewer.query().where({
      buildId: build.id,
    });
    expect(requested).toEqual([]);
  });
});
