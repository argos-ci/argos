import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it } from "vitest";

import type { AutomationActionTypeDef } from "@/automation/actions/schema";
import { knex } from "@/database";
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

    it("writes the columns the previous release reads", async () => {
      const baseData = getBaseData(project, slackChannel);
      const linear = await AutomationRule.query().insert(baseData);
      const branched = await AutomationRule.query().insert({
        ...baseData,
        graph: {
          ...baseData.graph,
          steps: [
            {
              id: "branch",
              type: "branch",
              paths: [
                {
                  id: "path",
                  name: "Main",
                  when: { match: "all", conditions: [] },
                  steps: baseData.graph.steps,
                },
              ],
              otherwise: { id: "otherwise", steps: [] },
            },
          ],
        },
      });

      const legacyColumns = await knex("automation_rules")
        .whereIn("id", [linear.id, branched.id])
        .orderBy("id")
        .select("on", "if", "then");
      expect(legacyColumns).toEqual([
        {
          on: ["build.completed"],
          if: {
            all: [{ type: "build-conclusion", value: "changes-detected" }],
          },
          then: [
            {
              action: "sendSlackMessage",
              actionPayload: { channelId: slackChannel.slackId },
            },
          ],
        },
        { on: [], if: { all: [] }, then: [] },
      ]);
    });

    it("rebuilds the graph from what the previous release writes", async () => {
      const slack = (channelId: string) => ({
        action: "sendSlackMessage",
        actionPayload: { channelId },
      });
      const [inserted] = await knex("automation_rules")
        .insert({
          active: true,
          name: "Written by the previous release",
          projectId: project.id,
          on: JSON.stringify(["build.completed"]),
          if: JSON.stringify({ all: [] }),
          then: JSON.stringify([slack("C1")]),
        })
        .returning("id");
      invariant(inserted, "The rule was inserted");
      const getGraph = async () =>
        (await AutomationRule.query().findById(inserted.id).throwIfNotFound())
          .graph;
      expect(await getGraph()).toEqual(
        createLinearAutomationGraph({
          events: ["build.completed"],
          conditions: [],
          actions: [slack("C1")],
        }),
      );

      await knex("automation_rules")
        .where({ id: inserted.id })
        .update({ then: JSON.stringify([slack("C2")]) });
      expect(await getGraph()).toEqual(
        createLinearAutomationGraph({
          events: ["build.completed"],
          conditions: [],
          actions: [slack("C2")],
        }),
      );

      // A write through the model sets the graph, which the trigger keeps.
      const { graph } = getBaseData(project, slackChannel);
      await AutomationRule.query().findById(inserted.id).patch({ graph });
      expect(await getGraph()).toEqual(graph);
    });
  });
});
