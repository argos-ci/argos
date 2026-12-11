import {
  AccountPermission,
  AutomationEmailSubscriptionStatus,
  WebhookEvent,
} from "@/gql/graphql";

import type { AutomationTargets } from "../ActionFields";

type StoryAccount = Extract<
  AutomationTargets["account"],
  { __typename: "Team" }
>;

function createMember(id: string, name: string, color: string) {
  return {
    __typename: "User" as const,
    id,
    name,
    slug: name.toLowerCase().replace(" ", "-"),
    avatar: {
      __typename: "AccountAvatar" as const,
      url: null,
      color,
      initial: name.charAt(0),
    },
  };
}

const STORY_MEMBERS = [
  createMember("ada", "Ada Lovelace", "#7c3aed"),
  createMember("grace", "Grace Hopper", "#0891b2"),
  createMember("alan", "Alan Turing", "#ea580c"),
] satisfies AutomationTargets["members"];

/**
 * An account with Slack and a channel of each webhook kind, and a project
 * with a few members and webhooks, for stories.
 */
export function createStoryTargets(
  overrides: Partial<StoryAccount> = {},
): AutomationTargets {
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
    members: STORY_MEMBERS,
    webhooks: [
      {
        __typename: "Webhook",
        id: "deploys",
        url: "https://hooks.acme.dev/argos/deploys",
        events: [],
      },
      {
        __typename: "Webhook",
        id: "ci",
        url: "https://ci.acme.dev/webhooks/argos",
        events: [WebhookEvent.BuildCompleted],
      },
    ],
    emailSubscriptions: [
      {
        __typename: "AutomationEmailSubscription",
        id: "design",
        email: "design@agency.dev",
        status: AutomationEmailSubscriptionStatus.Confirmed,
      },
      {
        __typename: "AutomationEmailSubscription",
        id: "client",
        email: "client@example.com",
        status: AutomationEmailSubscriptionStatus.Pending,
      },
      {
        __typename: "AutomationEmailSubscription",
        id: "former",
        email: "former@example.com",
        status: AutomationEmailSubscriptionStatus.Unsubscribed,
      },
    ],
    accountSlug: "acme",
    isProjectPrivate: false,
    refetch: async () => {},
    resendEmailConfirmation: async () => {},
  };
}
