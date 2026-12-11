import { z } from "zod";

import {
  AUTOMATION_EVENT_LABELS,
  AutomationEvents,
  type AutomationEvent,
} from "./automation-event.js";

/** As many reviewers as a person would ask on one build. */
export const MAX_AUTOMATION_REVIEWERS = 20;

/** A team, not a mailing list: a larger audience belongs in a channel. */
export const MAX_AUTOMATION_EMAIL_RECIPIENTS = 50;

/**
 * Each new address gets a confirmation email, which the API also limits per
 * project and day.
 */
export const MAX_AUTOMATION_EMAIL_ADDRESSES = 10;

const MAX_AUTOMATION_EMAIL_NOTE_LENGTH = 1000;

const channelNameMessage = { message: "Must be 256 characters or less" };

/** An address outside the team, as an email action stores it. */
export const AutomationEmailAddressSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: "Enter a valid email address" }));

const projectMemberIdsDescription =
  "The `id` of a member as `getAutomationActionTargets` lists it in `members`.";

const channelWebhookIdDescription = (list: string) =>
  `The \`id\` of a channel as \`getAutomationActionTargets\` lists it in \`${list}\`.`;

/**
 * An action as a client names its target, before the API resolves it: a
 * Slack channel by id or name, a Teams or Discord channel or a webhook by
 * its id, reviewers and email recipients by their user id, other email
 * recipients by their address.
 */
export const AutomationActionInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sendSlackMessage"),
    payload: z.object({
      slackId: z
        .string()
        .max(256, channelNameMessage)
        .optional()
        .default("")
        .meta({
          description:
            "The channel's id in Slack, such as `C0123456789`. Used instead of `name` when set.",
        }),
      name: z
        .string()
        .min(1, { message: "Enter a channel" })
        .max(256, channelNameMessage)
        .meta({
          description:
            "The channel's name, such as `builds`, with or without `#`.",
        }),
    }),
  }),
  z.object({
    type: z.literal("sendMsTeamsMessage"),
    payload: z.object({
      webhookId: z
        .string()
        .min(1, { message: "Choose a channel" })
        .meta({ description: channelWebhookIdDescription("msTeamsChannels") }),
    }),
  }),
  z.object({
    type: z.literal("sendDiscordMessage"),
    payload: z.object({
      webhookId: z
        .string()
        .min(1, { message: "Choose a channel" })
        .meta({ description: channelWebhookIdDescription("discordChannels") }),
    }),
  }),
  z.object({
    type: z.literal("callWebhook"),
    payload: z.object({
      webhookId: z.string().min(1, { message: "Choose a webhook" }).meta({
        description:
          "The `id` of a webhook as `getAutomationActionTargets` lists it in `webhooks`.",
      }),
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
    payload: z
      .object({
        userIds: z
          .array(z.string())
          .max(MAX_AUTOMATION_EMAIL_RECIPIENTS, {
            message: `Choose ${MAX_AUTOMATION_EMAIL_RECIPIENTS} recipients or fewer`,
          })
          .meta({
            description: `The users to email, empty for none. ${projectMemberIdsDescription}`,
          }),
        emails: z
          .array(AutomationEmailAddressSchema)
          .max(MAX_AUTOMATION_EMAIL_ADDRESSES, {
            message: `Add ${MAX_AUTOMATION_EMAIL_ADDRESSES} addresses or fewer`,
          })
          .optional()
          .default([])
          .meta({
            description:
              "Other addresses to email, such as people outside the team. Argos emails each new address once to ask for confirmation, and emails it only once it confirms.",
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
      })
      .refine(
        (payload) => payload.userIds.length > 0 || payload.emails.length > 0,
        { message: "Choose a recipient", path: ["userIds"] },
      ),
  }),
]);

export type AutomationActionInput = z.output<
  typeof AutomationActionInputSchema
>;

export type AutomationActionType = AutomationActionInput["type"];

/**
 * The events an action runs on, or null for every event: an email and a review
 * request are about a build to look at, which `test.regressed` doesn't have
 * (its build is a reference build nobody reviews). An email also sends a
 * schedule's summary; a review request needs a build.
 */
function getActionEvents(
  type: AutomationActionType,
): readonly AutomationEvent[] | null {
  switch (type) {
    case "sendEmail":
      return [
        AutomationEvents.BuildCompleted,
        AutomationEvents.BuildReviewed,
        AutomationEvents.Schedule,
      ];
    case "requestReview":
      return [AutomationEvents.BuildCompleted, AutomationEvents.BuildReviewed];
    default:
      return null;
  }
}

/**
 * Whether a rule being edited can send an action once, as a test. A webhook
 * call would send a real event the endpoint acts on, and a review request
 * would be a real one, on a real build.
 */
export function checkIsTestableActionType(type: AutomationActionType): boolean {
  switch (type) {
    case "callWebhook":
    case "requestReview":
      return false;
    default:
      return true;
  }
}

/** Why an action can't run on every event of a trigger, or null when it can. */
export function getActionEventsIssue(
  type: AutomationActionType,
  events: readonly AutomationEvent[],
): string | null {
  const supported = getActionEvents(type);
  const unsupported = events.find((event) => !supported?.includes(event));
  return supported && unsupported
    ? `This action doesn't run on ${AUTOMATION_EVENT_LABELS[unsupported]}`
    : null;
}

export function checkActionFitsEvents(
  type: AutomationActionType,
  events: readonly AutomationEvent[],
) {
  return getActionEventsIssue(type, events) === null;
}
