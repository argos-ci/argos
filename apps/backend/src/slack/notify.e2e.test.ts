import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import { NotificationWorkflow } from "@/database/models";
import type { Project, SlackChannel } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { notifySlackChannelAction } from "./notify";

const test = base.extend<{
  project: Project;
  channel: SlackChannel;
}>({
  project: async ({}, use) => {
    await setupDatabase();
    const account = await factory.TeamAccount.create();
    invariant(account.teamId, "A team account has a team");
    await factory.TeamUser.create({ teamId: account.teamId });
    await use(await factory.Project.create({ accountId: account.id }));
  },
  channel: async ({}, use) => {
    await use(await factory.SlackChannel.create({ name: "design" }));
  },
});

describe("notifySlackChannelAction", () => {
  test("warns about a rule posting to the channel from a branch path", async ({
    project,
    channel,
  }) => {
    await factory.AutomationRule.create({
      projectId: project.id,
      name: "Branched",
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
                id: "path",
                name: "Changes",
                when: {
                  match: "all",
                  conditions: [
                    { type: "build-conclusion", value: "changes-detected" },
                  ],
                },
                steps: [
                  {
                    id: "slack",
                    type: "action",
                    action: {
                      action: "sendSlackMessage",
                      actionPayload: { channelId: channel.slackId },
                    },
                  },
                ],
              },
            ],
            otherwise: { id: "otherwise", steps: [] },
          },
        ],
      },
    });
    await factory.AutomationRule.create({
      projectId: project.id,
      name: "Elsewhere",
    });

    await notifySlackChannelAction(channel, "archived");

    const workflow = await NotificationWorkflow.query().findOne({
      type: "slack_automation_action_unavailable",
    });
    expect(workflow?.data).toMatchObject({
      action: "archived",
      channelName: "design",
      automationRules: [{ name: "Branched" }],
    });
  });
});
