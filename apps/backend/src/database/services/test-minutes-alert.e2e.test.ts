import { invariant } from "@argos/util/invariant";
import { test as base, beforeEach, describe, expect, vi } from "vitest";

import { Account, NotificationWorkflow, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { countTestMinutes } from "@/test-report/testing";

import { sendTestMinutesAlert } from "./test-minutes-alert";

const INCLUDED_TEST_MINUTES = 5000;

const test = base.extend<{ account: Account; project: Project }>({
  account: async ({}, use) => {
    await setupDatabase();
    await factory.Plan.create({
      name: "free",
      includedTestMinutes: INCLUDED_TEST_MINUTES,
    });
    await use(await factory.UserAccount.create({ slug: "jane" }));
  },
  project: async ({ account }, use) => {
    await use(await factory.Project.create({ accountId: account.id }));
  },
});

beforeEach(() => {
  vi.spyOn(notificationWorkflowJob, "push").mockReset().mockResolvedValue();
});

/** The usage is cached on the instance, and each run loads its account. */
async function sendAlert(account: Account) {
  await sendTestMinutesAlert(
    await Account.query().findById(account.id).throwIfNotFound(),
  );
}

async function getAlertLevels() {
  const workflows = await NotificationWorkflow.query()
    .where({ type: "test_minutes_limit" })
    .orderBy("id");
  return workflows.map((workflow) => {
    invariant("level" in workflow.data, "An alert has a level");
    return workflow.data.level;
  });
}

describe("sendTestMinutesAlert", () => {
  test("warns a Hobby account, then tells it the limit is reached, once each", async ({
    account,
    project,
  }) => {
    await countTestMinutes({ projectId: project.id, minutes: 4499 });
    await sendAlert(account);
    await expect(getAlertLevels()).resolves.toEqual([]);

    await countTestMinutes({ projectId: project.id, minutes: 1 });
    await sendAlert(account);
    await sendAlert(account);
    await expect(getAlertLevels()).resolves.toEqual(["warning"]);

    await countTestMinutes({ projectId: project.id, minutes: 500 });
    // Two runs analyzed at once.
    await Promise.all([sendAlert(account), sendAlert(account)]);
    await sendAlert(account);
    await expect(getAlertLevels()).resolves.toEqual(["warning", "reached"]);
  });

  test("starts over with each period", async ({ account, project }) => {
    await countTestMinutes({ projectId: project.id, minutes: 5000 });
    await account.$query().patch({
      lastTestMinutesAlertLevel: "reached",
      lastTestMinutesAlertAt: new Date(
        Date.now() - 40 * 86_400_000,
      ).toISOString(),
    });
    await sendAlert(account);
    await expect(getAlertLevels()).resolves.toEqual(["reached"]);
  });

  test("leaves out an account on another plan", async ({
    account,
    project,
  }) => {
    const plan = await factory.Plan.create({
      name: "enterprise",
      includedTestMinutes: 100,
    });
    await account.$query().patch({ forcedPlanId: plan.id });
    await countTestMinutes({ projectId: project.id, minutes: 5000 });
    await sendAlert(account);
    await expect(getAlertLevels()).resolves.toEqual([]);
  });
});
