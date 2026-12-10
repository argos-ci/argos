import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AuditTrail,
  AutomationActionRun,
  AutomationRun,
  type AutomationRule,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { job as automationJob } from "./job";
import { runScheduledAutomationRules } from "./schedule";

// Monday 9:00 in Paris; the previous Monday is the period's start.
const NOW = new Date("2026-12-14T08:00:00.000Z");
const PERIOD_START = "2026-12-07T08:00:00.000Z";
const IN_PERIOD = "2026-12-10T12:00:00.000Z";

describe("scheduled automation rules", () => {
  let project: Project;

  beforeEach(async () => {
    await setupDatabase();
    vi.spyOn(automationJob, "push").mockResolvedValue();
    project = await factory.Project.create();
  });

  async function createRule(nextScheduledAt = NOW.toISOString()) {
    const slackChannel = await factory.SlackChannel.create();
    return factory.AutomationRule.create({
      projectId: project.id,
      nextScheduledAt,
      graph: {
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
              action: "sendSlackMessage",
              actionPayload: { channelId: slackChannel.slackId },
            },
          },
        ],
      },
    });
  }

  async function getRuns(rule: AutomationRule) {
    const runs = await AutomationRun.query()
      .where({ automationRuleId: rule.id })
      .orderBy("id");
    const actionRuns = await AutomationActionRun.query().whereIn(
      "automationRunId",
      runs.map((run) => run.id),
    );
    return { runs, actionRuns };
  }

  it("sends the activity since its previous time, once", async () => {
    const rule = await createRule();
    const [reviewed, rejected] = await Promise.all([
      factory.Build.create({ projectId: project.id, createdAt: IN_PERIOD }),
      factory.Build.create({ projectId: project.id, createdAt: IN_PERIOD }),
      // Before the period.
      factory.Build.create({
        projectId: project.id,
        createdAt: "2026-12-01T12:00:00.000Z",
      }),
    ]);
    await factory.BuildReview.createMany(4, [
      { buildId: reviewed.id, state: "approved", createdAt: IN_PERIOD },
      // A second approval of the same build counts it once.
      { buildId: reviewed.id, state: "approved", createdAt: IN_PERIOD },
      { buildId: rejected.id, state: "rejected", createdAt: IN_PERIOD },
      // Argos approved it: nobody reviewed it.
      {
        buildId: rejected.id,
        state: "approved",
        automatic: true,
        createdAt: IN_PERIOD,
      },
    ]);
    const tests = await factory.Test.createMany(2, { projectId: project.id });
    await AuditTrail.query().insert(
      [...tests, ...tests].map((test) => ({
        date: IN_PERIOD,
        accountId: project.accountId,
        projectId: project.id,
        testId: test.id,
        action: "test.regressed" as const,
      })),
    );

    await runScheduledAutomationRules(NOW);
    // The same time again: already run.
    await runScheduledAutomationRules(NOW);

    const { runs, actionRuns } = await getRuns(rule);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      event: "schedule",
      buildId: null,
      visitedNodeIds: ["post"],
      summary: {
        from: PERIOD_START,
        to: NOW.toISOString(),
        timeZone: "Europe/Paris",
        builds: 2,
        approvedBuilds: 1,
        rejectedBuilds: 1,
        regressedTests: 2,
      },
    });
    expect(runs[0]?.projectEventId).not.toBeNull();
    expect(actionRuns.map((actionRun) => actionRun.stepId)).toEqual(["post"]);
    expect(automationJob.push).toHaveBeenCalledTimes(1);
    expect((await rule.$query()).nextScheduledAt).toEqual(
      new Date("2026-12-21T08:00:00.000Z"),
    );
  });

  it("records the run of a period without activity, and sends nothing", async () => {
    const rule = await createRule();

    await runScheduledAutomationRules(NOW);

    const { runs, actionRuns } = await getRuns(rule);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      visitedNodeIds: [],
      projectEventId: null,
      summary: { builds: 0, approvedBuilds: 0, regressedTests: 0 },
    });
    expect(actionRuns).toEqual([]);
    expect(automationJob.push).not.toHaveBeenCalled();
  });

  it("leaves a rule whose time hasn't come", async () => {
    const rule = await createRule("2026-12-21T08:00:00.000Z");

    await runScheduledAutomationRules(NOW);

    expect((await getRuns(rule)).runs).toEqual([]);
  });
});
