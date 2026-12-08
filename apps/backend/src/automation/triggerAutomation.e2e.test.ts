import type { AutomationCondition } from "@argos/schemas/automation-condition";
import { AutomationEvents } from "@argos/schemas/automation-event";
import type {
  AutomationConditionGroup,
  AutomationStep,
} from "@argos/schemas/automation-graph";
import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it } from "vitest";

import {
  AutomationActionRun,
  AutomationRun,
  Build,
  checkIsBuildScreenshotBucket,
  Project,
  SlackChannel,
  type BuildScreenshotBucket,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { AutomationActionTypeDef } from "./actions/schema";
import { payloadSchema } from "./actions/sendSlackMessage/payload";
import { triggerAutomation } from "./triggerAutomation";
import type { AutomationMessage } from "./types/events";

async function getCompareScreenshotBucket(
  build: Build,
): Promise<BuildScreenshotBucket> {
  const compareScreenshotBucket = await build.$relatedQuery(
    "compareScreenshotBucket",
  );
  invariant(
    compareScreenshotBucket &&
      checkIsBuildScreenshotBucket(compareScreenshotBucket),
    `Compare screenshot bucket not found for build: ${build.id}`,
  );
  return compareScreenshotBucket;
}

async function getBuildCompletedMessage(
  build: Build,
): Promise<AutomationMessage> {
  return {
    event: AutomationEvents.BuildCompleted,
    payload: {
      build,
      compareScreenshotBucket: await getCompareScreenshotBucket(build),
    },
  };
}

describe("automation/triggerAutomation", () => {
  let project: Project;
  let build: Build;
  let slackChannel: SlackChannel;

  beforeEach(async () => {
    await setupDatabase();
    project = await factory.Project.create();
    build = await factory.Build.create({ projectId: project.id });
    slackChannel = await factory.SlackChannel.create();
  });

  function createSlackRule(conditions: AutomationCondition[]) {
    return factory.AutomationRule.create({
      projectId: project.id,
      graph: createLinearAutomationGraph({
        events: ["build.completed"],
        conditions,
        actions: [
          {
            action: "sendSlackMessage",
            actionPayload: { channelId: slackChannel.slackId },
          },
        ],
      }),
    });
  }

  describe("triggerAutomation", () => {
    it("should create AutomationRun and AutomationActionRun", async () => {
      const automationRule = await createSlackRule([]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
      invariant(automationRuns[0], "AutomationRun should be defined");

      const actionRuns = await AutomationActionRun.query().where({
        automationRunId: automationRuns[0].id,
      });
      expect(actionRuns).toHaveLength(1);
      invariant(actionRuns[0], "AutomationActionRun should be defined");
      expect(actionRuns[0].action).toBe("sendSlackMessage");
      invariant(
        "channelId" in actionRuns[0].actionPayload,
        "ActionPayload should have channelId",
      );
      expect(actionRuns[0].actionPayload.channelId).toBe(slackChannel.slackId);
      expect(actionRuns[0].jobStatus).toBe("pending");
    });

    it("should trigger if rule conditions match", async () => {
      const build = await factory.Build.create({
        projectId: project.id,
        conclusion: "changes-detected",
      });

      const automationRule = await createSlackRule([
        {
          type: "build-conclusion",
          value: "changes-detected",
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should trigger if build mode condition matches", async () => {
      const build = await factory.Build.create({
        projectId: project.id,
        mode: "monitoring",
      });

      const automationRule = await createSlackRule([
        {
          type: "build-mode",
          value: "monitoring",
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should trigger if build branch glob condition matches", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "release/2026-05",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          glob: {
            type: "build-branch",
            value: "release/*",
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should not trigger if build branch glob condition does not match", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "feature/login",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          glob: {
            type: "build-branch",
            value: "release/*",
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(0);
    });

    it("should trigger if build branch glob not condition matches", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "feature/login",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          not: {
            glob: {
              type: "build-branch",
              value: "release/*",
            },
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should trigger if build branch exact condition matches", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "release/2026-05",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          type: "build-branch",
          value: "release/2026-05",
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should not trigger if build branch exact condition does not match", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "release/2026-05",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          type: "build-branch",
          value: "release/*",
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(0);
    });

    it("should trigger if build branch exact not condition matches", async () => {
      const screenshotBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
        branch: "feature/login",
      });
      const build = await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: screenshotBucket.id,
      });

      const automationRule = await createSlackRule([
        {
          not: {
            type: "build-branch",
            value: "release/2026-05",
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should trigger if rule not conditions match", async () => {
      const build = await factory.Build.create({
        projectId: project.id,
        conclusion: "changes-detected",
      });

      const automationRule = await createSlackRule([
        {
          not: {
            type: "build-conclusion",
            value: "no-changes",
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
    });

    it("should not trigger if rule not conditions do not match", async () => {
      const build = await factory.Build.create({
        projectId: project.id,
        conclusion: "no-changes",
      });

      const automationRule = await createSlackRule([
        {
          not: {
            type: "build-conclusion",
            value: "no-changes",
          },
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(0);
    });

    it("should not create AutomationRun if rule conditions do not match", async () => {
      const build = await factory.Build.create({
        projectId: project.id,
        conclusion: "changes-detected",
      });

      const automationRule = await createSlackRule([
        {
          type: "build-conclusion",
          value: "no-changes",
        },
      ]);

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(0);
    });

    it("should create multiple AutomationRunActionRuns if rule has multiple actions", async () => {
      const otherSlackChannel = await factory.SlackChannel.create();
      const automationRule = await factory.AutomationRule.create({
        projectId: project.id,
        graph: createLinearAutomationGraph({
          events: ["build.completed"],
          conditions: [],
          actions: [
            {
              action: "sendSlackMessage",
              actionPayload: {
                channelId: slackChannel.slackId,
              },
            },
            {
              action: "sendSlackMessage",
              actionPayload: {
                channelId: otherSlackChannel.slackId,
              },
            },
          ],
        }),
      });

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRuns = await AutomationRun.query().where({
        automationRuleId: automationRule.id,
        buildId: build.id,
      });
      expect(automationRuns).toHaveLength(1);
      invariant(automationRuns[0], "AutomationRun should be defined");

      const actionRuns = await AutomationActionRun.query().where({
        automationRunId: automationRuns[0].id,
      });
      expect(actionRuns).toHaveLength(2);
      invariant(actionRuns[0], "AutomationActionRun should be defined");
      invariant(actionRuns[1], "AutomationActionRun should be defined");
      expect((actionRuns[0].actionPayload as any).channelId).toBe(
        slackChannel.slackId,
      );
      expect((actionRuns[1].actionPayload as any).channelId).toBe(
        otherSlackChannel.slackId,
      );
    });
  });

  describe("branches", () => {
    let otherSlackChannel: SlackChannel;

    beforeEach(async () => {
      otherSlackChannel = await factory.SlackChannel.create();
      build = await factory.Build.create({
        projectId: project.id,
        conclusion: "changes-detected",
      });
    });

    function slack(
      id: string,
      channel: SlackChannel,
    ): AutomationStep<AutomationActionTypeDef> {
      return {
        id,
        type: "action",
        action: {
          action: "sendSlackMessage",
          actionPayload: { channelId: channel.slackId },
        },
      };
    }

    function conclusionIs(
      value: "changes-detected" | "no-changes",
    ): AutomationConditionGroup {
      return {
        match: "all",
        conditions: [{ type: "build-conclusion", value }],
      };
    }

    function createRule(input: {
      when?: AutomationConditionGroup;
      steps: AutomationStep<AutomationActionTypeDef>[];
    }) {
      return factory.AutomationRule.create({
        projectId: project.id,
        graph: {
          version: 1,
          trigger: {
            events: ["build.completed"],
            when: input.when ?? { match: "all", conditions: [] },
          },
          steps: input.steps,
        },
      });
    }

    /**
     * The channels the rule's run posts to, or null when it did not run.
     */
    async function triggerAndGetChannelIds(automationRuleId: string) {
      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });
      const automationRun = await AutomationRun.query().findOne({
        automationRuleId,
        buildId: build.id,
      });
      if (!automationRun) {
        return null;
      }
      const actionRuns = await AutomationActionRun.query()
        .where({ automationRunId: automationRun.id })
        .orderBy("id");
      return actionRuns.map(
        (actionRun) => payloadSchema.parse(actionRun.actionPayload).channelId,
      );
    }

    it("runs the steps before a branch, then the first path that matches", async () => {
      const rule = await createRule({
        steps: [
          slack("before", slackChannel),
          {
            id: "branch",
            type: "branch",
            paths: [
              {
                id: "no-changes",
                name: "No changes",
                when: conclusionIs("no-changes"),
                steps: [slack("no-changes-action", slackChannel)],
              },
              {
                id: "changes",
                name: "Changes",
                when: conclusionIs("changes-detected"),
                steps: [slack("changes-action", otherSlackChannel)],
              },
              {
                id: "always",
                name: "Always",
                when: { match: "all", conditions: [] },
                steps: [slack("always-action", slackChannel)],
              },
            ],
            otherwise: { id: "otherwise", steps: [] },
          },
        ],
      });

      expect(await triggerAndGetChannelIds(rule.id)).toEqual([
        slackChannel.slackId,
        otherSlackChannel.slackId,
      ]);
    });

    it("records the route it took and the step of each action", async () => {
      const rule = await createRule({
        steps: [
          slack("before", slackChannel),
          {
            id: "branch",
            type: "branch",
            paths: [
              {
                id: "no-changes",
                name: "No changes",
                when: conclusionIs("no-changes"),
                steps: [slack("no-changes-action", slackChannel)],
              },
              {
                id: "changes",
                name: "Changes",
                when: conclusionIs("changes-detected"),
                steps: [slack("changes-action", otherSlackChannel)],
              },
            ],
            otherwise: { id: "otherwise", steps: [] },
          },
        ],
      });

      await triggerAutomation({
        projectId: project.id,
        message: await getBuildCompletedMessage(build),
      });

      const automationRun = await AutomationRun.query().findOne({
        automationRuleId: rule.id,
        buildId: build.id,
      });
      invariant(automationRun, "The rule did not run");
      expect(automationRun.visitedNodeIds).toEqual([
        "before",
        "branch",
        "changes",
        "changes-action",
      ]);
      const actionRuns = await AutomationActionRun.query()
        .where({ automationRunId: automationRun.id })
        .orderBy("id");
      expect(actionRuns.map((actionRun) => actionRun.stepId)).toEqual([
        "before",
        "changes-action",
      ]);
    });

    it("takes otherwise when no path matches", async () => {
      const rule = await createRule({
        steps: [
          {
            id: "branch",
            type: "branch",
            paths: [
              {
                id: "no-changes",
                name: "No changes",
                when: conclusionIs("no-changes"),
                steps: [slack("no-changes-action", slackChannel)],
              },
            ],
            otherwise: {
              id: "otherwise",
              steps: [slack("otherwise-action", otherSlackChannel)],
            },
          },
        ],
      });

      expect(await triggerAndGetChannelIds(rule.id)).toEqual([
        otherSlackChannel.slackId,
      ]);
    });

    it("records the run when the path taken has no action", async () => {
      const rule = await createRule({
        steps: [
          {
            id: "branch",
            type: "branch",
            paths: [
              {
                id: "changes",
                name: "Changes",
                when: conclusionIs("changes-detected"),
                steps: [],
              },
            ],
            otherwise: {
              id: "otherwise",
              steps: [slack("otherwise-action", slackChannel)],
            },
          },
        ],
      });

      expect(await triggerAndGetChannelIds(rule.id)).toEqual([]);
    });

    it("fires a trigger matching any condition when one matches", async () => {
      const rule = await createRule({
        when: {
          match: "any",
          conditions: [
            { type: "build-conclusion", value: "no-changes" },
            { type: "build-conclusion", value: "changes-detected" },
          ],
        },
        steps: [slack("action", slackChannel)],
      });

      expect(await triggerAndGetChannelIds(rule.id)).toEqual([
        slackChannel.slackId,
      ]);
    });

    it("does not fire a trigger matching any condition when none matches", async () => {
      const rule = await createRule({
        when: {
          match: "any",
          conditions: [
            { type: "build-conclusion", value: "no-changes" },
            { type: "build-name", value: "other" },
          ],
        },
        steps: [slack("action", slackChannel)],
      });

      expect(await triggerAndGetChannelIds(rule.id)).toBeNull();
    });
  });
});
