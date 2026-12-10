import { AutomationEmailSubscription } from "@/database/models";
import { getAutomationEmailSubscriptionUrl } from "@/database/services/automation-email-subscription";
import { sendEmailTemplate } from "@/email/send-email-template";
import { createModelJob } from "@/job-core";

/** Ask an address a rule names to confirm it wants the emails. */
async function sendConfirmation(subscription: AutomationEmailSubscription) {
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
    idempotencyKey: `automation-email-confirmation/${subscription.id}`,
  });
}

export const automationEmailConfirmationJob = createModelJob(
  "automationEmailConfirmation",
  AutomationEmailSubscription,
  sendConfirmation,
  // A subscription goes with its project.
  { ignoreMissing: true },
);
