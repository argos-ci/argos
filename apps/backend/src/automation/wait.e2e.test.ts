import type { AutomationStep } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AutomationActionRun,
  AutomationRun,
  checkIsBuildScreenshotBucket,
  type AutomationRule,
  type Build,
  type Project,
  type SlackChannel,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import type { AutomationActionTypeDef } from "./actions/schema";
import { job as automationJob } from "./job";
import { triggerAutomation } from "./triggerAutomation";
import {
  cancelReplacedAutomationRunWaits,
  resumeAutomationRunsOnReview,
  resumeDueAutomationRuns,
} from "./wait";

type Step = AutomationStep<AutomationActionTypeDef>;

const HOUR = 60 * 60 * 1000;

describe("automation waits", () => {
  let project: Project;
  let build: Build;
  let slackChannel: SlackChannel;

  beforeEach(async () => {
    await setupDatabase();
    vi.spyOn(automationJob, "push").mockResolvedValue();
    project = await factory.Project.create();
    build = await factory.Build.create({ projectId: project.id });
    slackChannel = await factory.SlackChannel.create();
  });

  function post(id: string): Step {
    return {
      id,
      type: "action",
      action: {
        action: "sendSlackMessage",
        actionPayload: { channelId: slackChannel.slackId },
      },
    };
  }

  function createRule(steps: Step[]) {
    return factory.AutomationRule.create({
      projectId: project.id,
      graph: {
        version: 1,
        trigger: {
          events: ["build.completed"],
          when: { match: "all", conditions: [] },
        },
        steps,
      },
    });
  }

  async function getPayload(onBuild: Build) {
    const compareScreenshotBucket = await onBuild.$relatedQuery(
      "compareScreenshotBucket",
    );
    invariant(
      compareScreenshotBucket &&
        checkIsBuildScreenshotBucket(compareScreenshotBucket),
      "The build has no compare bucket",
    );
    return { build: onBuild, compareScreenshotBucket };
  }

  async function trigger(onBuild: Build = build) {
    await triggerAutomation({
      projectId: project.id,
      projectEventId: null,
      message: { event: "build.completed", payload: await getPayload(onBuild) },
    });
  }

  async function review(state: "approved" | "commented" | "rejected") {
    await resumeAutomationRunsOnReview({
      ...(await getPayload(build)),
      buildReview: await factory.BuildReview.create({
        buildId: build.id,
        state,
      }),
    });
  }

  async function getRun(rule: AutomationRule) {
    const run = await AutomationRun.query().findOne({
      automationRuleId: rule.id,
    });
    invariant(run, "The rule didn't run");
    const actionRuns = await AutomationActionRun.query()
      .where({ automationRunId: run.id })
      .orderBy("id");
    return {
      run,
      actionStepIds: actionRuns.map((actionRun) => actionRun.stepId),
    };
  }

  const reviewWait = (timeoutMinutes = 60): Step => ({
    id: "wait",
    type: "waitForReview",
    timeoutMinutes,
    approved: { id: "approved", steps: [post("thanks")] },
    rejected: { id: "rejected", steps: [post("fix")] },
    timedOut: { id: "timed-out", steps: [post("reminder")] },
  });

  it("stops at a delay, then goes on with the steps after it", async () => {
    const rule = await createRule([
      post("before"),
      { id: "delay", type: "delay", minutes: 60 },
      post("after"),
    ]);

    await trigger();
    const waiting = await getRun(rule);
    expect(waiting.run).toMatchObject({
      waitStepId: "delay",
      visitedNodeIds: ["before", "delay"],
    });
    expect(waiting.actionStepIds).toEqual(["before"]);

    // Not due yet.
    await resumeDueAutomationRuns(new Date(Date.now() + HOUR / 2));
    expect((await getRun(rule)).actionStepIds).toEqual(["before"]);

    await resumeDueAutomationRuns(new Date(Date.now() + 2 * HOUR));
    const resumed = await getRun(rule);
    expect(resumed.run).toMatchObject({
      waitStepId: null,
      waitUntil: null,
      visitedNodeIds: ["before", "delay", "after"],
    });
    expect(resumed.actionStepIds).toEqual(["before", "after"]);
  });

  it("takes the path of the review that ends the wait", async () => {
    const rule = await createRule([reviewWait()]);
    await trigger();

    // A comment leaves the build to be reviewed.
    await review("commented");
    expect((await getRun(rule)).run.waitStepId).toBe("wait");

    await review("rejected");
    const { run, actionStepIds } = await getRun(rule);
    expect(run.visitedNodeIds).toEqual(["wait", "rejected", "fix"]);
    expect(run.waitUntil).toBeNull();
    expect(actionStepIds).toEqual(["fix"]);
  });

  it("takes Timed out when no review comes in time", async () => {
    const rule = await createRule([reviewWait()]);
    await trigger();

    await resumeDueAutomationRuns(new Date(Date.now() + 2 * HOUR));

    const { run, actionStepIds } = await getRun(rule);
    expect(run.visitedNodeIds).toEqual(["wait", "timed-out", "reminder"]);
    expect(actionStepIds).toEqual(["reminder"]);
  });

  it("takes a review that came during the delay before it", async () => {
    build = await build
      .$query()
      .patchAndFetch({ conclusion: "changes-detected" });
    const rule = await createRule([
      { id: "delay", type: "delay", minutes: 60 },
      reviewWait(),
    ]);
    await trigger();

    // No run waits for a review yet: the delay ignores it.
    await review("approved");
    expect((await getRun(rule)).run.waitStepId).toBe("delay");

    await resumeDueAutomationRuns(new Date(Date.now() + 2 * HOUR));
    const { run, actionStepIds } = await getRun(rule);
    expect(run.visitedNodeIds).toEqual(["delay", "wait", "approved", "thanks"]);
    expect(run.waitUntil).toBeNull();
    expect(actionStepIds).toEqual(["thanks"]);
  });

  it("reads the review again before timing out", async () => {
    build = await build
      .$query()
      .patchAndFetch({ conclusion: "changes-detected" });
    const rule = await createRule([reviewWait()]);
    await trigger();
    // Recorded without reaching the run: its resume failed.
    await factory.BuildReview.create({ buildId: build.id, state: "rejected" });

    await resumeDueAutomationRuns(new Date(Date.now() + 2 * HOUR));
    const { run, actionStepIds } = await getRun(rule);
    expect(run.visitedNodeIds).toEqual(["wait", "rejected", "fix"]);
    expect(actionStepIds).toEqual(["fix"]);
  });

  it("cancels the waits on earlier builds of the pull request", async () => {
    const pullRequest = await factory.PullRequest.create();
    const createPullRequestBuild = async () => {
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
      });
      return factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: bucket.id,
        githubPullRequestId: pullRequest.id,
      });
    };
    const earlier = await createPullRequestBuild();
    const rule = await createRule([reviewWait()]);
    await trigger(earlier);

    const newer = await createPullRequestBuild();
    await cancelReplacedAutomationRunWaits(await getPayload(newer));

    const { run } = await getRun(rule);
    expect(run).toMatchObject({ waitUntil: null, cancelReason: "replaced" });
  });

  it("stops a run whose rule was deactivated or lost its wait", async () => {
    const deactivated = await createRule([reviewWait()]);
    const edited = await createRule([
      { id: "delay", type: "delay", minutes: 60 },
      post("after"),
    ]);
    await trigger();
    await deactivated.$query().patch({ active: false });
    await edited.$query().patch({
      graph: { ...edited.graph, steps: [post("after")] },
    });

    await resumeDueAutomationRuns(new Date(Date.now() + 2 * HOUR));

    expect((await getRun(deactivated)).run.cancelReason).toBe(
      "ruleDeactivated",
    );
    const { run, actionStepIds } = await getRun(edited);
    expect(run.cancelReason).toBe("stepRemoved");
    expect(actionStepIds).toEqual([]);
  });
});
