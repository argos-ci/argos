import { AutomationEmailSubscription } from "@/database/models";
import {
  checkHasRecentConfirmation,
  getAutomationEmailSubscriptionUrl,
} from "@/database/services/automation-email-subscription";
import { sendEmailTemplate } from "@/email/send-email-template";
import { createModelJob } from "@/job-core";
import { redisLock } from "@/util/redis";

/**
 * Ask an address a rule names to confirm it wants the emails. An address gets
 * one confirmation a day across Argos: a project added it again, or another
 * team did, and it waits for a resend after that day.
 */
async function sendConfirmation(subscription: AutomationEmailSubscription) {
  // Under one lock per address: two projects adding it at once would both
  // find no confirmation sent.
  await redisLock.acquire(
    ["automation-email-confirmation", subscription.email],
    async () => {
      if (await checkHasRecentConfirmation(subscription.email)) {
        return;
      }
      const { project } = await subscription
        .$clone()
        .$fetchGraph("project.account");
      await sendEmailTemplate({
        template: "automation_email_confirmation",
        to: [subscription.email],
        data: {
          email: subscription.email,
          accountSlug: project.account.slug,
          projectName: project.name,
          confirmUrl: getAutomationEmailSubscriptionUrl(subscription),
        },
        // Stable across the job's retries, new for each resend.
        idempotencyKey: `automation-email-confirmation/${subscription.id}/${subscription.confirmationSentAt ?? "first"}`,
      });
      await AutomationEmailSubscription.query()
        .findById(subscription.id)
        .patch({ confirmationSentAt: new Date().toISOString() });
    },
  );
}

export const automationEmailConfirmationJob = createModelJob(
  "automationEmailConfirmation",
  AutomationEmailSubscription,
  sendConfirmation,
  // A subscription goes with its project.
  { ignoreMissing: true },
);
