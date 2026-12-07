import { invariant } from "@argos/util/invariant";

import { DiscordLogo } from "@/containers/DiscordLogo";
import { MsTeamsLogo } from "@/containers/MsTeamsLogo";
import { SlackColoredLogo } from "@/containers/Slack";
import type { AutomationAction } from "@/util/automation";

export const ACTIONS = [
  {
    type: "sendSlackMessage",
    label: "Post in Slack",
    icon: SlackColoredLogo,
  },
  {
    type: "sendMsTeamsMessage",
    label: "Post in Microsoft Teams",
    icon: MsTeamsLogo,
  },
  {
    type: "sendDiscordMessage",
    label: "Post in Discord",
    icon: DiscordLogo,
  },
] as const satisfies {
  type: AutomationAction["type"];
  label: string;
  icon: React.ComponentType;
}[];

export function getActionDefinition(type: string) {
  const definition = ACTIONS.find((action) => action.type === type);
  invariant(definition, `No definition for the ${type} action`);
  return definition;
}
