import { z } from "zod";

import {
  automationSummaryEmailPreviewData,
  automationSummaryEmailSchema,
  renderAutomationSummaryEmail,
} from "@/automation/actions/sendEmail/summary-email";

import { defineEmailTemplate } from "../template";

/** The activity summary for an address outside the team, which confirmed it. */
export const handler = defineEmailTemplate({
  type: "automation_summary_email",
  schema: automationSummaryEmailSchema.extend({ unsubscribeUrl: z.url() }),
  previewData: {
    ...automationSummaryEmailPreviewData,
    projectUrl: null,
    unsubscribeUrl: "https://app.argos-ci.com/~/automation-emails/xxx",
  },
  email: ({ unsubscribeUrl, ...data }) =>
    renderAutomationSummaryEmail(data, {
      name: null,
      preferencesUrl: null,
      unsubscribeUrl,
    }),
});
