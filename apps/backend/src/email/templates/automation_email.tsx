import { z } from "zod";

import {
  automationEmailPreviewData,
  automationEmailSchema,
  renderAutomationEmail,
} from "@/automation/actions/sendEmail/email";

import { defineEmailTemplate } from "../template";

/** The build summary for an address outside the team, which confirmed it. */
export const handler = defineEmailTemplate({
  type: "automation_email",
  schema: automationEmailSchema.extend({ unsubscribeUrl: z.url() }),
  previewData: {
    ...automationEmailPreviewData,
    buildUrl: null,
    unsubscribeUrl: "https://app.argos-ci.com/~/automation-emails/xxx",
  },
  email: ({ unsubscribeUrl, ...data }) =>
    renderAutomationEmail(data, {
      name: null,
      preferencesUrl: null,
      unsubscribeUrl,
    }),
});
