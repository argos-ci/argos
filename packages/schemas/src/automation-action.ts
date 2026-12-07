import { z } from "zod";

export const AutomationSlackActionTypeSchema = z.literal("sendSlackMessage");

export type AutomationSlackActionType = z.infer<
  typeof AutomationSlackActionTypeSchema
>;

export const AutomationMsTeamsActionTypeSchema =
  z.literal("sendMsTeamsMessage");

export type AutomationMsTeamsActionType = z.infer<
  typeof AutomationMsTeamsActionTypeSchema
>;

export const AutomationDiscordActionTypeSchema =
  z.literal("sendDiscordMessage");

export type AutomationDiscordActionType = z.infer<
  typeof AutomationDiscordActionTypeSchema
>;

export type AutomationActionType =
  | AutomationSlackActionType
  | AutomationMsTeamsActionType
  | AutomationDiscordActionType;

const channelNameMessage = { message: "Must be 256 characters or less" };

/**
 * An action as a client names its target, before the API resolves it: a
 * Slack channel by id or name, a Teams or Discord channel by webhook id.
 */
export const AutomationActionInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: AutomationSlackActionTypeSchema,
    payload: z.object({
      slackId: z.string().max(256, channelNameMessage).optional().default(""),
      name: z
        .string()
        .min(1, { message: "Enter a channel" })
        .max(256, channelNameMessage),
    }),
  }),
  z.object({
    type: AutomationMsTeamsActionTypeSchema,
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a channel" }),
    }),
  }),
  z.object({
    type: AutomationDiscordActionTypeSchema,
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a channel" }),
    }),
  }),
]);

export type AutomationActionInput = z.output<
  typeof AutomationActionInputSchema
>;
