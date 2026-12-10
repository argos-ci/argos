import { SlackChannel, type SlackInstallation } from "@/database/models";
import { getSlackErrorCode, postMessageToSlackChannel } from "@/slack/channel";

import { AutomationActionFailureError } from "../../automationActionError";
import { defineAutomationAction } from "../../defineAutomationAction";
import { type AutomationMessage } from "../../types/events";
import { getAutomationMessage } from "../message";
import { buildSlackMessage } from "./message";
import { type Payload } from "./payload";

type ExpandedPayload = {
  slackChannel: SlackChannel;
  slackInstallation: SlackInstallation;
};

/**
 * Expand the Slack payload.
 */
async function expandPayload(payload: Payload): Promise<ExpandedPayload> {
  const { channelId } = payload;

  const slackChannel = await SlackChannel.query()
    .findOne({ slackId: channelId })
    .withGraphFetched("slackInstallation");

  if (!slackChannel) {
    throw new AutomationActionFailureError(
      "Argos no longer finds this Slack channel. Choose another channel.",
    );
  }

  if (slackChannel.archived) {
    throw new AutomationActionFailureError(
      `#${slackChannel.name} is archived. Choose another channel.`,
    );
  }

  return { slackChannel, slackInstallation: slackChannel.slackInstallation };
}

export const automationAction = defineAutomationAction<Payload>({
  process: async (input) => {
    const message = await getAutomationMessage(input.ctx.automationActionRun);

    await sendSlackMessage({ message, payload: input.payload });
  },
  test: async (input) => {
    await sendSlackMessage({ ...input, isTestMessage: true });
  },
});

/**
 * Send a Slack message for a given automation message.
 */
async function sendSlackMessage(args: {
  message: AutomationMessage;
  payload: Payload;
  isTestMessage?: boolean;
}): Promise<void> {
  const { message, payload, isTestMessage = false } = args;
  const [{ blocks, text }, richPayload] = await Promise.all([
    buildSlackMessage({ message, isTestMessage }),
    expandPayload(payload),
  ]);

  const { slackChannel, slackInstallation } = richPayload;
  try {
    await postMessageToSlackChannel({
      installation: slackInstallation,
      channel: slackChannel.slackId,
      text,
      blocks,
    });
  } catch (error) {
    const reason = getSlackFailureReason(error, slackChannel);
    throw reason ? new AutomationActionFailureError(reason) : error;
  }
}

/**
 * What a Slack refusal means for the rule's author, or null for an error
 * worth retrying. Slack answers with a code that names nothing to fix.
 */
function getSlackFailureReason(error: unknown, channel: SlackChannel) {
  switch (getSlackErrorCode(error)) {
    case "not_in_channel":
      return `The Argos app isn't in #${channel.name}. Invite it to the channel, or choose another one.`;
    case "channel_not_found":
      return `Argos can't find #${channel.name}. Invite the Argos app to it if it's private, or choose another channel.`;
    case "is_archived":
      return `#${channel.name} is archived. Choose another channel.`;
    case "invalid_auth":
    case "not_authed":
    case "token_revoked":
    case "account_inactive":
      return "Slack disconnected Argos from this workspace. Reconnect Slack in team settings.";
    default:
      return null;
  }
}
