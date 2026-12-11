import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AutomationActionTypeDef } from "@/automation/actions/schema";
import { processAutomationActionRun } from "@/automation/job";
import {
  AutomationActionRun,
  Build,
  Project,
  SlackChannel,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { postMessageToSlackChannel } from "@/slack/channel";

vi.mock("@/slack/channel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/slack/channel")>()),
  postMessageToSlackChannel: vi.fn(),
}));

const mockPostMessageToSlackChannel = vi.mocked(postMessageToSlackChannel);

describe("automation/job", () => {
  let project: Project;
  let build: Build;
  let slackChannel: SlackChannel;

  beforeEach(async () => {
    await setupDatabase();
    mockPostMessageToSlackChannel.mockClear();
    project = await factory.Project.create();
    build = await factory.Build.create({ projectId: project.id });
    slackChannel = await factory.SlackChannel.create();
  });

  it("should complete AutomationActionRun with success if action succeeds", async () => {
    const automationRule = await factory.AutomationRule.create({
      projectId: project.id,
      graph: createLinearAutomationGraph({
        events: ["build.completed"],
        conditions: [],
        actions: [
          {
            action: "sendSlackMessage",
            actionPayload: { channelId: slackChannel.slackId },
          },
        ],
      }),
    });
    const automationRun = await factory.AutomationRun.create({
      automationRuleId: automationRule.id,
      buildId: build.id,
    });
    const actionRun = await factory.AutomationActionRun.create({
      automationRunId: automationRun.id,
      action: "sendSlackMessage",
      actionPayload: { channelId: slackChannel.slackId },
      jobStatus: "pending",
    });
    await processAutomationActionRun(actionRun);
    const updatedActionRun = await AutomationActionRun.query().findById(
      actionRun.id,
    );
    expect(updatedActionRun?.jobStatus).toBe("complete");
    expect(updatedActionRun?.conclusion).toBe("success");
    expect(updatedActionRun?.completedAt).toBeTruthy();
  });

  it("should set conclusion to failed and set failureReason if action throws AutomationActionFailureError", async () => {
    // Use a non-existent slack channel to force failure
    const automationRule = await factory.AutomationRule.create({
      projectId: project.id,
      graph: createLinearAutomationGraph({
        events: ["build.completed"],
        conditions: [],
        actions: [
          {
            action: "sendSlackMessage",
            actionPayload: { channelId: "1234" },
          },
        ],
      }),
    });
    const automationRun = await factory.AutomationRun.create({
      automationRuleId: automationRule.id,
      buildId: build.id,
    });
    const actionRun = await factory.AutomationActionRun.create({
      automationRunId: automationRun.id,
      action: "sendSlackMessage",
      actionPayload: { channelId: "1234" },
      jobStatus: "pending",
    });
    await processAutomationActionRun(actionRun);
    const updatedActionRun = await AutomationActionRun.query().findById(
      actionRun.id,
    );
    expect(updatedActionRun?.jobStatus).toBe("complete");
    expect(updatedActionRun?.conclusion).toBe("failed");
    expect(updatedActionRun?.failureReason).toMatch(
      /no longer finds this Slack channel/,
    );
  });

  async function processAction(action: AutomationActionTypeDef) {
    const automationRule = await factory.AutomationRule.create({
      projectId: project.id,
      graph: createLinearAutomationGraph({
        events: ["build.completed"],
        conditions: [],
        actions: [action],
      }),
    });
    const automationRun = await factory.AutomationRun.create({
      automationRuleId: automationRule.id,
      buildId: build.id,
    });
    const actionRun = await factory.AutomationActionRun.create({
      automationRunId: automationRun.id,
      ...action,
      jobStatus: "pending",
    });
    await processAutomationActionRun(actionRun);
    return AutomationActionRun.query().findById(actionRun.id).throwIfNotFound();
  }

  it("fails with what to fix when Slack refuses the message", async () => {
    mockPostMessageToSlackChannel.mockRejectedValueOnce(
      Object.assign(new Error("An API error occurred: not_in_channel"), {
        data: { ok: false, error: "not_in_channel" },
      }),
    );
    const actionRun = await processAction({
      action: "sendSlackMessage",
      actionPayload: { channelId: slackChannel.slackId },
    });
    expect(actionRun).toMatchObject({
      jobStatus: "complete",
      conclusion: "failed",
      failureReason: `The Argos app isn't in #${slackChannel.name}. Invite it to the channel, or choose another one.`,
    });
  });

  it("fails with Discord's reason when it refuses the webhook for good", async () => {
    const webhook = await factory.DiscordWebhook.create();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response('{"message": "Unknown Webhook", "code": 10015}', {
        status: 404,
      }),
    );
    const actionRun = await processAction({
      action: "sendDiscordMessage",
      actionPayload: { webhookId: webhook.id },
    });
    expect(actionRun).toMatchObject({
      jobStatus: "complete",
      conclusion: "failed",
      failureReason: expect.stringMatching(
        /^Discord rejected the message \(HTTP 404\)/,
      ),
    });
  });

  it("should throw if action payload does not match schema", async () => {
    await expect(
      factory.AutomationRule.create({
        projectId: project.id,
        graph: createLinearAutomationGraph<AutomationActionTypeDef>({
          events: ["build.completed"],
          conditions: [],
          actions: [
            {
              action: "sendSlackMessage",
              // @ts-expect-error the payload is deliberately missing `channelId`
              actionPayload: {},
            },
          ],
        }),
      }),
    ).rejects.toThrow(/^graph\.steps\.0\.action\.actionPayload\.channelId: /);
  });
});
