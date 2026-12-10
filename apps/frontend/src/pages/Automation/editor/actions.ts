import type { AutomationActionInput } from "@argos/schemas/automation-action";
import { invariant } from "@argos/util/invariant";
import { MailIcon, UserPlusIcon, WebhookIcon } from "lucide-react";

import { DiscordLogo } from "@/containers/DiscordLogo";
import { MsTeamsLogo } from "@/containers/MsTeamsLogo";
import { SlackColoredLogo } from "@/containers/Slack";

export const ACTIONS = [
  {
    type: "sendSlackMessage",
    label: "Post in Slack",
    icon: SlackColoredLogo,
    testable: true,
  },
  {
    type: "sendMsTeamsMessage",
    label: "Post in Microsoft Teams",
    icon: MsTeamsLogo,
    testable: true,
  },
  {
    type: "sendDiscordMessage",
    label: "Post in Discord",
    icon: DiscordLogo,
    testable: true,
  },
  {
    type: "callWebhook",
    label: "Call a webhook",
    icon: WebhookIcon,
    // A test would send a real event, which the endpoint would act on.
    testable: false,
  },
  {
    type: "requestReview",
    label: "Request a review",
    icon: UserPlusIcon,
    // A test request would be a real one, on a real build.
    testable: false,
  },
  {
    type: "sendEmail",
    label: "Send an email",
    icon: MailIcon,
    testable: true,
  },
] as const satisfies {
  type: AutomationActionInput["type"];
  label: string;
  icon: React.ComponentType;
  /** Whether it can be sent once for the latest build, to try it. */
  testable: boolean;
}[];

export function getActionDefinition(type: AutomationActionInput["type"]) {
  const definition = ACTIONS.find((action) => action.type === type);
  invariant(definition, `No definition for the ${type} action`);
  return definition;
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
