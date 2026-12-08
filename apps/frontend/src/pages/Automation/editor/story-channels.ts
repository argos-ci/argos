import { AccountPermission } from "@/gql/graphql";

import type { AutomationChannels } from "../ActionFields";

type TeamChannels = Extract<
  AutomationChannels["account"],
  { __typename: "Team" }
>;

/** An account with Slack and a channel of each webhook kind, for stories. */
export function createStoryChannels(
  overrides: Partial<TeamChannels> = {},
): AutomationChannels {
  return {
    account: {
      __typename: "Team",
      id: "account",
      slug: "acme",
      permissions: [AccountPermission.Admin, AccountPermission.View],
      slackInstallation: {
        __typename: "SlackInstallation",
        id: "slack",
        teamName: "Acme",
        isUpToDate: true,
      },
      msTeamsWebhooks: [
        { __typename: "MsTeamsWebhook", id: "teams", name: "Design reviews" },
      ],
      discordWebhooks: [
        { __typename: "DiscordWebhook", id: "discord", name: "releases" },
      ],
      ...overrides,
    },
    accountSlug: "acme",
    refetch: async () => {},
  };
}
