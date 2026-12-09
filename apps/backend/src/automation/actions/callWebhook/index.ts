import { invariant } from "@argos/util/invariant";

import { UnretryableError } from "@/job-core";
import { findProjectWebhook, sendEventToWebhookOnce } from "@/webhook/manage";

import { AutomationActionFailureError } from "../../automationActionError";
import { defineAutomationAction } from "../../defineAutomationAction";
import { type Payload } from "./payload";

/**
 * Sends the run's event to a webhook, as a delivery of its own: the webhook's
 * deliveries page shows how it went, and the retries follow its ladder.
 */
export const automationAction = defineAutomationAction<Payload>({
  process: async (input) => {
    const { automationRun } = await input.ctx.automationActionRun.$fetchGraph(
      "automationRun.build.project",
    );
    const { build, projectEventId } = automationRun;
    invariant(build, "build relation not found", UnretryableError);
    if (!projectEventId) {
      throw new AutomationActionFailureError(
        "The event was not recorded, so there was nothing to send.",
      );
    }

    const webhook = await findProjectWebhook(
      build.project,
      input.payload.webhookId,
    );
    if (!webhook) {
      throw new AutomationActionFailureError(
        "The webhook was deleted, or no longer receives this project's events. Choose another.",
      );
    }

    await sendEventToWebhookOnce({
      webhookId: webhook.id,
      eventId: projectEventId,
    });
  },
});
