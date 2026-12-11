import type { AutomationActionType } from "@argos/schemas/automation-action";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { MailIcon, UserPlusIcon, WebhookIcon } from "lucide-react";

import { DiscordLogo } from "@/containers/DiscordLogo";
import { MsTeamsLogo } from "@/containers/MsTeamsLogo";
import { SlackColoredLogo } from "@/containers/Slack";

import type { EditorAction, EditorStep } from "./graph";
import { REMOVE_STEP_LABEL, STEPS, type StepDefinition } from "./steps";

export const ACTIONS = [
  { type: "sendSlackMessage", label: "Post in Slack", icon: SlackColoredLogo },
  {
    type: "sendMsTeamsMessage",
    label: "Post in Microsoft Teams",
    // A node has less room than a menu.
    nodeLabel: "Post in Teams",
    icon: MsTeamsLogo,
  },
  { type: "sendDiscordMessage", label: "Post in Discord", icon: DiscordLogo },
  { type: "callWebhook", label: "Call a webhook", icon: WebhookIcon },
  { type: "requestReview", label: "Request a review", icon: UserPlusIcon },
  { type: "sendEmail", label: "Send an email", icon: MailIcon },
] as const satisfies {
  type: AutomationActionType;
  label: string;
  /** As its node names it, when shorter than `label`. */
  nodeLabel?: string;
  icon: React.ComponentType;
}[];

export function getActionDefinition(type: AutomationActionType) {
  const definition = ACTIONS.find((action) => action.type === type);
  invariant(definition, `No definition for the ${type} action`);
  return definition;
}

export function getActionNodeLabel(type: AutomationActionType) {
  const definition = getActionDefinition(type);
  return "nodeLabel" in definition ? definition.nodeLabel : definition.label;
}

export function getStepDefinition(step: EditorStep): StepDefinition {
  if (step.type !== "action") {
    return STEPS[step.type];
  }
  const { label, icon } = getActionDefinition(step.action.type);
  return { label, icon, removeLabel: REMOVE_STEP_LABEL };
}

/** An action as its runs name it, which may be one this page predates. */
export function getActionLabel(actionName: string) {
  return (
    ACTIONS.find((action) => action.type === actionName)?.label ?? actionName
  );
}

/** A webhook's endpoint without its scheme. */
export function formatWebhookUrl(url: string) {
  return url.replace(/^https?:\/\//, "");
}

/**
 * A channel as chat apps write it: "#releases". Slack names are typed by
 * hand, with or without their "#".
 */
export function formatChannelName(name: string) {
  return `#${name.replace(/^#/, "")}`;
}

type ChannelWebhook = { id: string; name: string };

/** The name of each Teams and Discord channel, by webhook id. */
export function getChannelNames(account: {
  msTeamsWebhooks: readonly ChannelWebhook[];
  discordWebhooks: readonly ChannelWebhook[];
}): Record<string, string> {
  return Object.fromEntries(
    [...account.msTeamsWebhooks, ...account.discordWebhooks].map((webhook) => [
      webhook.id,
      webhook.name,
    ]),
  );
}

type ChatAction = Extract<
  EditorAction,
  { type: "sendSlackMessage" | "sendMsTeamsMessage" | "sendDiscordMessage" }
>;

/** The channel a chat action posts in: "#releases". */
export function getChannelLabel(
  action: ChatAction,
  /** The name of each Teams and Discord channel, by webhook id. */
  channelNames: Record<string, string>,
) {
  if (action.type === "sendSlackMessage") {
    const { name, slackId } = action.payload;
    return name ? formatChannelName(name) : slackId || "No channel yet";
  }
  const { webhookId } = action.payload;
  if (!webhookId) {
    return "No channel yet";
  }
  const name = channelNames[webhookId];
  return name ? formatChannelName(name) : "Deleted channel";
}

/** Where an action goes, as the list of rules shows it. */
export type ActionDestination = {
  /** The same for two actions going to the same place. */
  key: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
};

/**
 * Where an action goes: its channel, how many it emails, or what it does
 * when it goes nowhere in particular.
 */
export function getActionDestination(
  action: EditorAction,
  /** The name of each Teams and Discord channel, by webhook id. */
  channelNames: Record<string, string>,
): ActionDestination {
  const { icon } = getActionDefinition(action.type);
  switch (action.type) {
    case "sendSlackMessage":
    case "sendMsTeamsMessage":
    case "sendDiscordMessage": {
      const label = getChannelLabel(action, channelNames);
      // Two Teams or Discord webhooks can share a channel name.
      const target =
        action.type === "sendSlackMessage" ? label : action.payload.webhookId;
      return { key: `${action.type}:${target}`, icon, label };
    }
    case "callWebhook":
      return { key: action.type, icon, label: "Webhook" };
    case "requestReview":
      return { key: action.type, icon, label: "Review request" };
    case "sendEmail": {
      const count =
        action.payload.userIds.length + (action.payload.emails?.length ?? 0);
      return {
        key: `${action.type}:${count}`,
        icon,
        label: `Email · ${count}`,
      };
    }
    default:
      assertNever(action);
  }
}
