import {
  automationSummaryEmailPreviewData,
  automationSummaryEmailSchema,
  renderAutomationSummaryEmail,
} from "@/automation/actions/sendEmail/summary-email";

import { defineNotificationHandler } from "../workflow-types";

export const handler = defineNotificationHandler({
  type: "automation_summary_email",
  category: "automation",
  schema: automationSummaryEmailSchema,
  previewData: automationSummaryEmailPreviewData,
  email: ({ ctx, ...data }) =>
    renderAutomationSummaryEmail(data, {
      name: ctx.user.name,
      preferencesUrl: ctx.preferencesUrl,
      unsubscribeUrl: null,
    }),
});
