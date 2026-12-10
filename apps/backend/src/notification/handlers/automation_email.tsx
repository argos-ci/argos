import {
  automationEmailPreviewData,
  automationEmailSchema,
  renderAutomationEmail,
} from "@/automation/actions/sendEmail/email";

import { defineNotificationHandler } from "../workflow-types";

export const handler = defineNotificationHandler({
  type: "automation_email",
  category: "automation",
  schema: automationEmailSchema,
  previewData: automationEmailPreviewData,
  email: ({ ctx, ...data }) =>
    renderAutomationEmail(data, {
      name: ctx.user.name,
      preferencesUrl: ctx.preferencesUrl,
      unsubscribeUrl: null,
    }),
});
