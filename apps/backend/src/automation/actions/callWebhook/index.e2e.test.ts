import { test as base, describe, expect } from "vitest";

import {
  WebhookDelivery,
  type Account,
  type Build,
  type Webhook,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { sendProjectEvent } from "@/event/send";

import { automationAction } from ".";

const test = base.extend<{ account: Account; build: Build }>({
  account: async ({}, use) => {
    await setupDatabase();
    await use(await factory.TeamAccount.create());
  },
  build: async ({ account }, use) => {
    const project = await factory.Project.create({ accountId: account.id });
    await use(await factory.Build.create({ projectId: project.id }));
  },
});

/** Run the action of a rule the build's completion triggered. */
async function callWebhook(input: {
  build: Build;
  webhook: Webhook;
  projectEventId: string | null;
}) {
  const { build, webhook, projectEventId } = input;
  const automationRule = await factory.AutomationRule.create({
    projectId: build.projectId,
  });
  const automationRun = await factory.AutomationRun.create({
    automationRuleId: automationRule.id,
    buildId: build.id,
    projectEventId,
  });
  const payload = { webhookId: webhook.id };
  const automationActionRun = await factory.AutomationActionRun.create({
    automationRunId: automationRun.id,
    action: "callWebhook",
    actionPayload: payload,
  });
  await automationAction.process({ payload, ctx: { automationActionRun } });
}

describe("callWebhook", () => {
  test("sends the event once, even to a webhook subscribed to it", async ({
    account,
    build,
  }) => {
    const [automationOnly, subscribed] = await Promise.all([
      factory.Webhook.create({ accountId: account.id, events: [] }),
      factory.Webhook.create({
        accountId: account.id,
        events: ["build.completed"],
      }),
    ]);
    const event = await sendProjectEvent({ name: "build.completed", build });

    for (const webhook of [automationOnly, automationOnly, subscribed]) {
      await callWebhook({ build, webhook, projectEventId: event.id });
    }

    const deliveries = await WebhookDelivery.query().where({
      eventId: event.id,
    });
    expect(deliveries.map((delivery) => delivery.webhookId).sort()).toEqual(
      [automationOnly.id, subscribed.id].sort(),
    );
  });

  test("fails for a webhook that doesn't cover the project", async ({
    build,
  }) => {
    const otherAccount = await factory.TeamAccount.create();
    const webhook = await factory.Webhook.create({
      accountId: otherAccount.id,
      events: [],
    });
    const event = await sendProjectEvent({ name: "build.completed", build });

    await expect(
      callWebhook({ build, webhook, projectEventId: event.id }),
    ).rejects.toThrow("The webhook was deleted, or no longer receives");
    expect(await WebhookDelivery.query().where({ eventId: event.id })).toEqual(
      [],
    );
  });

  test("fails when the event was not recorded", async ({ account, build }) => {
    const webhook = await factory.Webhook.create({
      accountId: account.id,
      events: [],
    });

    await expect(
      callWebhook({ build, webhook, projectEventId: null }),
    ).rejects.toThrow("The event was not recorded");
  });
});
