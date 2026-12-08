import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { beforeEach, describe, expect, it } from "vitest";

import type { AutomationActionTypeDef } from "@/automation/actions/schema";
import { factory, setupDatabase } from "@/database/testing";

import { AutomationRule } from "./AutomationRule";
import { Project } from "./Project";
import { SlackChannel } from "./SlackChannel";

function getBaseData(project: Project, slackChannel: SlackChannel) {
  return {
    active: true,
    name: "Slack notification on build changes",
    projectId: project.id,
    graph: createLinearAutomationGraph<AutomationActionTypeDef>({
      events: ["build.completed"],
      conditions: [{ type: "build-conclusion", value: "changes-detected" }],
      actions: [
        {
          action: "sendSlackMessage",
          actionPayload: { channelId: slackChannel.slackId },
        },
      ],
    }),
  };
}

describe("AutomationRule", () => {
  let project: Project;
  let slackChannel: SlackChannel;

  beforeEach(async () => {
    await setupDatabase();
    const data = await Promise.all([
      factory.Project.create(),
      factory.SlackChannel.create(),
    ]);
    project = data[0];
    slackChannel = data[1];
  });

  describe("create", () => {
    it("should inserts with correct data", async () => {
      const baseData = getBaseData(project, slackChannel);
      const rule = await AutomationRule.query().insert(baseData);
      expect(rule).toMatchObject({
        active: true,
        name: "Slack notification on build changes",
        graph: baseData.graph,
        projectId: project.id,
      });
    });

    it("should reject an unknown action in the graph", async () => {
      const { graph } = getBaseData(project, slackChannel);
      await expect(
        factory.AutomationRule.create({
          projectId: project.id,
          graph: {
            ...graph,
            steps: [
              {
                id: "action-1",
                type: "action",
                action: {
                  // @ts-expect-error the action is deliberately unknown
                  action: "unknownAction",
                  actionPayload: { channelId: slackChannel.slackId },
                },
              },
            ],
          },
        }),
      ).rejects.toThrow(/^graph\.steps\.0\.action\.action: /);
    });
  });
});
