import { beforeEach, describe, expect, it } from "vitest";

import { factory, setupDatabase } from "@/database/testing";

import { publishActionRunSettled, watchAutomationRuns } from "./run-events";

describe("watchAutomationRuns", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("tells a rule's watchers when an action of one of its runs settles", async () => {
    const [rule, otherRule] = await Promise.all([
      factory.AutomationRule.create(),
      factory.AutomationRule.create(),
    ]);
    const run = await factory.AutomationRun.create({
      automationRuleId: rule.id,
    });
    const actionRun = await factory.AutomationActionRun.create({
      automationRunId: run.id,
    });
    const events = watchAutomationRuns(rule.id);
    const otherEvents = watchAutomationRuns(otherRule.id);
    try {
      // Both emit once live, so nothing published from here is missed.
      expect((await events.next()).value).toEqual({
        automationRuleId: rule.id,
      });
      await otherEvents.next();

      await publishActionRunSettled(actionRun.id);

      expect((await events.next()).value).toEqual({
        automationRuleId: rule.id,
      });
      const otherEvent = await Promise.race([
        otherEvents.next(),
        new Promise((resolve) => setTimeout(() => resolve("none"), 300)),
      ]);
      expect(otherEvent).toBe("none");
    } finally {
      await events.return?.();
      await otherEvents.return?.();
    }
  });
});
