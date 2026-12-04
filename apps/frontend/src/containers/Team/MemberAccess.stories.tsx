import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  TeamMemberAccessTokens,
  TeamMemberAuthorizedApps,
} from "./MemberAccess";

type TokensTeam = ComponentProps<typeof TeamMemberAccessTokens>["team"];
type AppsTeam = ComponentProps<typeof TeamMemberAuthorizedApps>["team"];

const jane = {
  __typename: "User",
  id: "1",
  name: "Jane Cooper",
  slug: "jane",
  avatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#7c3aed",
    initial: "J",
  },
} as const;

const robert = {
  __typename: "User",
  id: "2",
  name: null,
  slug: "robert-fox-with-a-very-long-username",
  avatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#0891b2",
    initial: "R",
  },
} as const;

const tokensTeam = {
  __typename: "Team",
  id: "10",
  memberAccessTokens: [
    {
      __typename: "TeamMemberAccessToken",
      id: "3",
      name: "Release script",
      createdAt: "2026-11-28T09:00:00.000Z",
      expireAt: "2027-02-26T09:00:00.000Z",
      lastUsedAt: "2026-12-03T17:42:00.000Z",
      user: jane,
    },
    {
      __typename: "TeamMemberAccessToken",
      id: "2",
      name: "Visual review bot used by the design system nightly pipeline",
      createdAt: "2026-10-02T09:00:00.000Z",
      expireAt: null,
      lastUsedAt: null,
      user: robert,
    },
    {
      __typename: "TeamMemberAccessToken",
      id: "1",
      name: "Local scripts",
      createdAt: "2026-06-12T09:00:00.000Z",
      expireAt: "2026-09-10T09:00:00.000Z",
      lastUsedAt: "2026-09-01T12:00:00.000Z",
      user: jane,
    },
  ],
} satisfies TokensTeam;

const appsTeam = {
  __typename: "Team",
  id: "10",
  memberAuthorizedApps: [
    {
      __typename: "TeamMemberAuthorizedApp",
      id: "3",
      createdAt: "2026-12-01T09:00:00.000Z",
      lastUsedAt: "2026-12-04T08:12:00.000Z",
      scopes: ["profile", "projects:read", "reviews:write"],
      client: {
        __typename: "OAuthClient",
        id: "1",
        name: "Argos CLI",
        verified: true,
        knownAppId: "argos-cli",
      },
      user: jane,
    },
    {
      __typename: "TeamMemberAuthorizedApp",
      id: "2",
      createdAt: "2026-11-15T09:00:00.000Z",
      lastUsedAt: null,
      scopes: ["profile", "projects:read"],
      client: {
        __typename: "OAuthClient",
        id: "2",
        name: "Claude",
        verified: true,
        knownAppId: "claude",
      },
      user: robert,
    },
    {
      __typename: "TeamMemberAuthorizedApp",
      id: "1",
      createdAt: "2026-10-20T09:00:00.000Z",
      lastUsedAt: "2026-10-21T10:00:00.000Z",
      scopes: ["profile"],
      client: {
        __typename: "OAuthClient",
        id: "3",
        name: "Internal dashboard with an unusually long application name",
        verified: false,
        knownAppId: null,
      },
      user: jane,
    },
  ],
} satisfies AppsTeam;

const meta = {
  title: "Containers/Team/MemberAccess",
  decorators: [
    (Story) => (
      <div className="max-w-4xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Tokens: Story = {
  render: () => <TeamMemberAccessTokens team={tokensTeam} />,
};

export const NoTokens: Story = {
  render: () => (
    <TeamMemberAccessTokens team={{ ...tokensTeam, memberAccessTokens: [] }} />
  ),
};

export const Applications: Story = {
  render: () => <TeamMemberAuthorizedApps team={appsTeam} />,
};

export const NoApplications: Story = {
  render: () => (
    <TeamMemberAuthorizedApps
      team={{ ...appsTeam, memberAuthorizedApps: [] }}
    />
  ),
};
