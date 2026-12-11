import { MsTeamsWebhook } from "@/database/models";
import { postCardToMsTeamsWebhook } from "@/msteams/webhook";

import { AutomationActionFailureError } from "../../automationActionError";
import { defineAutomationAction } from "../../defineAutomationAction";
import { type AutomationMessage } from "../../types/events";
import { getAutomationMessage } from "../message";
import { buildMsTeamsCard } from "./card";
import { type Payload } from "./payload";

/**
 * Resolve the webhook referenced by the payload.
 */
async function expandPayload(payload: Payload): Promise<MsTeamsWebhook> {
  const { webhookId } = payload;

  const webhook = await MsTeamsWebhook.query().findById(webhookId);

  if (!webhook) {
    throw new AutomationActionFailureError(
      "This Microsoft Teams channel was removed from team settings. Choose another channel.",
    );
  }

  return webhook;
}

export const automationAction = defineAutomationAction<Payload>({
  process: async (input) => {
    const message = await getAutomationMessage(input.ctx.automationActionRun);

    await sendMsTeamsMessage({ message, payload: input.payload });
  },
  test: async (input) => {
    await sendMsTeamsMessage({ ...input, isTestMessage: true });
  },
});

/**
 * Send a Microsoft Teams message for a given automation message.
 */
async function sendMsTeamsMessage(args: {
  message: AutomationMessage;
  payload: Payload;
  isTestMessage?: boolean;
}): Promise<void> {
  const { message, payload, isTestMessage = false } = args;
  const [card, webhook] = await Promise.all([
    buildMsTeamsCard({ message, isTestMessage }),
    expandPayload(payload),
  ]);

  await postCardToMsTeamsWebhook({ webhook, card });
}
