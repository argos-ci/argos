import type { AutomationActionType } from "@argos/schemas/automation-action";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { MailIcon, UserPlusIcon, WebhookIcon } from "lucide-react";

import { DiscordLogo } from "@/containers/DiscordLogo";
import { MsTeamsLogo } from "@/containers/MsTeamsLogo";
import { SlackColoredLogo } from "@/containers/Slack";

import type { EditorAction } from "./graph";

export const ACTIONS = [
  { type: "sendSlackMessage", label: "Post in Slack", icon: SlackColoredLogo },
  {
    type: "sendMsTeamsMessage",
    label: "Post in Microsoft Teams",
    icon: MsTeamsLogo,
  },
  { type: "sendDiscordMessage", label: "Post in Discord", icon: DiscordLogo },
  { type: "callWebhook", label: "Call a webhook", icon: WebhookIcon },
  { type: "requestReview", label: "Request a review", icon: UserPlusIcon },
  { type: "sendEmail", label: "Send an email", icon: MailIcon },
] as const satisfies {
  type: AutomationActionType;
  label: string;
  icon: React.ComponentType;
}[];

export function getActionDefinition(type: AutomationActionType) {
  const definition = ACTIONS.find((action) => action.type === type);
  invariant(definition, `No definition for the ${type} action`);
  return definition;
}

/** An action as its node names it: a node has less room than a menu. */
export function getActionNodeLabel(type: AutomationActionType) {
  return type === "sendMsTeamsMessage"
    ? "Post in Teams"
    : getActionDefinition(type).label;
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
    case "sendSlackMessage": {
      const { name, slackId } = action.payload;
      const label = name ? formatChannelName(name) : slackId || "Slack";
      return { key: `${action.type}:${label}`, icon, label };
    }
    case "sendMsTeamsMessage":
    case "sendDiscordMessage": {
      const { webhookId } = action.payload;
      const name = channelNames[webhookId];
      return {
        key: `${action.type}:${webhookId}`,
        icon,
        label: name ? formatChannelName(name) : "Deleted channel",
      };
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
