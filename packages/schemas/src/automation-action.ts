import { z } from "zod";

/** As many reviewers as a person would ask on one build. */
const MAX_AUTOMATION_REVIEWERS = 20;

/** A team, not a mailing list: a larger audience belongs in a channel. */
const MAX_AUTOMATION_EMAIL_RECIPIENTS = 50;

const MAX_AUTOMATION_EMAIL_NOTE_LENGTH = 1000;

const channelNameMessage = { message: "Must be 256 characters or less" };

const projectMemberIdsDescription =
  "The `id` of a user as `listBuildReviewers` or `getMe` returns it. Each must be a member of the project.";

/**
 * An action as a client names its target, before the API resolves it: a
 * Slack channel by id or name, a Teams or Discord channel or a webhook by
 * its id, reviewers and email recipients by their user id.
 */
export const AutomationActionInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sendSlackMessage"),
    payload: z.object({
      slackId: z.string().max(256, channelNameMessage).optional().default(""),
      name: z
        .string()
        .min(1, { message: "Enter a channel" })
        .max(256, channelNameMessage),
    }),
  }),
  z.object({
    type: z.literal("sendMsTeamsMessage"),
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a channel" }),
    }),
  }),
  z.object({
    type: z.literal("sendDiscordMessage"),
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a channel" }),
    }),
  }),
  z.object({
    type: z.literal("callWebhook"),
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a webhook" }),
    }),
  }),
  z.object({
    type: z.literal("requestReview"),
    payload: z.object({
      userIds: z
        .array(z.string())
        .min(1, { message: "Choose a reviewer" })
        .max(MAX_AUTOMATION_REVIEWERS, {
          message: `Choose ${MAX_AUTOMATION_REVIEWERS} reviewers or fewer`,
        })
        .meta({
          description: `The users to ask. ${projectMemberIdsDescription}`,
        }),
    }),
  }),
  z.object({
    type: z.literal("sendEmail"),
    payload: z.object({
      userIds: z
        .array(z.string())
        .min(1, { message: "Choose a recipient" })
        .max(MAX_AUTOMATION_EMAIL_RECIPIENTS, {
          message: `Choose ${MAX_AUTOMATION_EMAIL_RECIPIENTS} recipients or fewer`,
        })
        .meta({
          description: `The users to email. ${projectMemberIdsDescription}`,
        }),
      note: z
        .string()
        .trim()
        .max(MAX_AUTOMATION_EMAIL_NOTE_LENGTH, {
          message: `Must be ${MAX_AUTOMATION_EMAIL_NOTE_LENGTH.toLocaleString("en-US")} characters or less`,
        })
        .optional()
        .default("")
        .meta({
          description:
            "Plain text shown above the build summary, such as what to look at.",
        }),
    }),
  }),
]);

export type AutomationActionInput = z.output<
  typeof AutomationActionInputSchema
>;
