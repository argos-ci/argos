import type { AutomationCondition } from "@argos/schemas/automation-condition";
import {
  AutomationEvents,
  type AutomationEvent,
  type BuildAutomationEvent,
} from "@argos/schemas/automation-event";
import type {
  AutomationConditionGroup,
  AutomationStep,
} from "@argos/schemas/automation-graph";
import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it } from "vitest";

import { knex } from "@/database";
import {
  AutomationActionRun,
  AutomationRun,
  Build,
  BuildReview,
  checkIsBuildScreenshotBucket,
  Project,
  SlackChannel,
  type BuildScreenshotBucket,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { AutomationActionTypeDef } from "./actions/schema";
import { payloadSchema } from "./actions/sendSlackMessage/payload";
import { triggerAutomation } from "./triggerAutomation";
import type { BuildAutomationMessage } from "./types/events";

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
): Promise<BuildAutomationMessage> {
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

  function createSlackRule(
    conditions: AutomationCondition[],
    events: AutomationEvent[] = ["build.completed"],
  ) {
    return factory.AutomationRule.create({
      projectId: project.id,
      graph: createLinearAutomationGraph({
        events,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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
        projectEventId: null,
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

  describe("conditions", () => {
    const stats = {
      added: 0,
      removed: 2,
      unchanged: 10,
      changed: 60,
      ignored: 0,
      failure: 0,
      retryFailure: 0,
      total: 72,
    };

    async function getMessage(
      event: BuildAutomationEvent,
      build: Build,
      review: Partial<Pick<BuildReview, "automatic" | "agent">>,
    ): Promise<BuildAutomationMessage> {
      switch (event) {
        case AutomationEvents.BuildCompleted:
          return getBuildCompletedMessage(build);
        case AutomationEvents.BuildReviewed:
          return {
            event,
            payload: {
              build,
              compareScreenshotBucket: await getCompareScreenshotBucket(build),
              buildReview: await factory.BuildReview.create({
                buildId: build.id,
                state: "approved",
                ...review,
              }),
            },
          };
        case AutomationEvents.TestRegressed: {
          const test = await factory.Test.create({
            projectId: project.id,
            name: "checkout/pay",
          });
          return {
            event,
            payload: {
              build,
              compareScreenshotBucket: await getCompareScreenshotBucket(build),
              test,
              testResolution: await factory.TestResolution.create({
                testId: test.id,
                projectId: project.id,
                regressedBuildId: build.id,
              }),
              changeRate: null,
            },
          };
        }
      }
    }

    it.for<{
      name: string;
      event: BuildAutomationEvent;
      condition: AutomationCondition;
      review?: Partial<Pick<BuildReview, "automatic" | "agent">>;
      fires: boolean;
    }>([
      {
        name: "more than 50 changed screenshots, with 60",
        event: "build.completed",
        condition: {
          type: "build-screenshot-count",
          status: "changed",
          operator: "gt",
          value: 50,
        },
        fires: true,
      },
      {
        name: "fewer than 1 ignored screenshot, with none",
        event: "build.completed",
        condition: {
          type: "build-screenshot-count",
          status: "ignored",
          operator: "lt",
          value: 1,
        },
        fires: true,
      },
      {
        name: "fewer than 2 removed screenshots, with 2",
        event: "build.completed",
        condition: {
          type: "build-screenshot-count",
          status: "removed",
          operator: "lt",
          value: 2,
        },
        fires: false,
      },
      {
        name: "a test whose name matches the pattern",
        event: "test.regressed",
        condition: { type: "test-name", value: "checkout/*" },
        fires: true,
      },
      {
        name: "a test whose name doesn't match the pattern",
        event: "test.regressed",
        condition: { type: "test-name", value: "search/*" },
        fires: false,
      },
      {
        name: "a merge queue build",
        event: "build.completed",
        condition: { type: "build-merge-queue", value: true },
        fires: true,
      },
      {
        name: "a build outside a merge queue",
        event: "build.completed",
        condition: { type: "build-merge-queue", value: false },
        fires: false,
      },
      {
        name: "an approval",
        event: "build.reviewed",
        condition: { type: "review-state", value: "approved" },
        fires: true,
      },
      {
        name: "a rejection, on an approval",
        event: "build.reviewed",
        condition: { type: "review-state", value: "rejected" },
        fires: false,
      },
      {
        name: "a review by a person",
        event: "build.reviewed",
        condition: { type: "review-by", value: "person" },
        fires: true,
      },
      {
        name: "a review by a coding agent",
        event: "build.reviewed",
        condition: { type: "review-by", value: "agent" },
        review: { agent: "claude-code" },
        fires: true,
      },
      {
        name: "a review by Argos, on an automatic approval",
        event: "build.reviewed",
        condition: { type: "review-by", value: "argos" },
        review: { automatic: true },
        fires: true,
      },
      {
        name: "a review not by Argos, on an automatic approval",
        event: "build.reviewed",
        condition: { not: { type: "review-by", value: "argos" } },
        review: { automatic: true },
        fires: false,
      },
    ])("$name", async ({ event, condition, review = {}, fires }) => {
      const build = await factory.Build.create({
        projectId: project.id,
        stats,
        mergeQueue: true,
      });
      const rule = await createSlackRule([condition], [event]);

      await triggerAutomation({
        projectId: project.id,
        projectEventId: null,
        message: await getMessage(event, build, review),
      });

      const runs = await AutomationRun.query().where({
        automationRuleId: rule.id,
      });
      expect(runs.length > 0).toBe(fires);
    });
  });

  describe("flaky changes", () => {
    /**
     * Four changes: one seen before (flaky), one of a flaky test (flaky), one
     * stable, one without a test (neither has a history, so not flaky). An
     * ignored change and an unchanged screenshot count in neither.
     */
    beforeEach(async () => {
      const [recurring, flakyTest, stable] = await factory.Test.createMany(3, {
        projectId: project.id,
      });
      invariant(recurring && flakyTest && stable, "Tests were not created");
      const yesterday = addDays(new Date(), -1).toISOString();
      await knex("test_stats_builds").insert({
        testId: flakyTest.id,
        date: yesterday,
        value: 10,
      });
      await knex("test_stats_fingerprints").insert([
        {
          testId: recurring.id,
          fingerprint: "seen",
          date: yesterday,
          value: 2,
        },
        // Eight different changes in ten builds: a flakiness of 0.4.
        ...Array.from({ length: 8 }, (_, index) => ({
          testId: flakyTest.id,
          fingerprint: `other-${index}`,
          date: yesterday,
          value: 1,
        })),
      ]);
      await build.$query().patch({
        stats: {
          added: 0,
          removed: 0,
          unchanged: 1,
          changed: 4,
          ignored: 1,
          failure: 0,
          retryFailure: 0,
          total: 6,
        },
      });
      const change = { buildId: build.id, score: 0.1 };
      await factory.ScreenshotDiff.createMany(6, [
        { ...change, testId: recurring.id, fingerprint: "seen" },
        { ...change, testId: flakyTest.id, fingerprint: "new" },
        { ...change, testId: stable.id, fingerprint: "new" },
        { ...change, testId: null, fingerprint: null },
        { ...change, testId: stable.id, fingerprint: "seen", ignored: true },
        { buildId: build.id, score: 0, testId: stable.id },
      ]);
    });

    it.for<{ name: string; condition: AutomationCondition; fires: boolean }>([
      {
        name: "more than 1 flaky change, with 2",
        condition: {
          type: "build-screenshot-count",
          status: "flaky",
          operator: "gt",
          value: 1,
        },
        fires: true,
      },
      {
        name: "more than 2 flaky changes, with 2",
        condition: {
          type: "build-screenshot-count",
          status: "flaky",
          operator: "gt",
          value: 2,
        },
        fires: false,
      },
      {
        name: "fewer than 3 changes that aren't flaky, with 2",
        condition: {
          type: "build-screenshot-count",
          status: "not-flaky",
          operator: "lt",
          value: 3,
        },
        fires: true,
      },
      {
        name: "more than 2 changes that aren't flaky, with 2",
        condition: {
          type: "build-screenshot-count",
          status: "not-flaky",
          operator: "gt",
          value: 2,
        },
        fires: false,
      },
    ])("$name", async ({ condition, fires }) => {
      const rule = await createSlackRule([condition]);

      await triggerAutomation({
        projectId: project.id,
        projectEventId: null,
        message: await getBuildCompletedMessage(build),
      });

      const runs = await AutomationRun.query().where({
        automationRuleId: rule.id,
      });
      expect(runs.length > 0).toBe(fires);
    });
  });
});
