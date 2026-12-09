import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AuditLogAuthType, AuditLogSource } from "@/gql/graphql";

import { AuditLogCard } from "./AuditLog";

type Entry = ComponentProps<typeof AuditLogCard>["entries"][number];

const jane = {
  __typename: "User",
  id: "1",
  avatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#7c3aed",
    initial: "J",
  },
} satisfies Entry["actor"];

const entries = [
  {
    __typename: "AuditLogEntry",
    id: "6",
    date: "2026-12-06T09:12:00.000Z",
    action: "member.level_changed",
    summary: "changed the role of John Smith (john) from member to owner",
    actorName: "Jane Doe",
    authType: AuditLogAuthType.Session,
    source: null,
    agent: null,
    actor: jane,
  },
  {
    __typename: "AuditLogEntry",
    id: "5",
    date: "2026-12-06T08:40:00.000Z",
    action: "project_token.revoked",
    summary: 'revoked the project API key "GitHub Actions"',
    actorName: "Jane Doe",
    authType: AuditLogAuthType.Oauth,
    source: AuditLogSource.Mcp,
    agent: { __typename: "Agent", id: "claude", name: "Claude" },
    actor: jane,
  },
  {
    __typename: "AuditLogEntry",
    id: "4",
    date: "2026-12-05T17:02:00.000Z",
    action: "member.joined",
    summary: "added Ada Lovelace (ada) to the team as member",
    actorName: "Identity provider",
    authType: AuditLogAuthType.Scim,
    source: null,
    agent: null,
    actor: null,
  },
  {
    __typename: "AuditLogEntry",
    id: "3",
    date: "2026-12-05T11:30:00.000Z",
    action: "project.updated",
    summary:
      'changed the private setting from off to on, the default base branch from "main" to "develop", the auto-approved branches from "main" to "release/*" of the project web',
    actorName: "Jane Doe",
    authType: AuditLogAuthType.Pat,
    source: AuditLogSource.Cli,
    agent: { __typename: "Agent", id: "claude-code", name: "Claude Code" },
    actor: jane,
  },
  {
    __typename: "AuditLogEntry",
    id: "2",
    date: "2026-12-04T10:00:00.000Z",
    action: "media.deleted",
    summary: 'deleted the media "checkout.png" in the project web',
    actorName: "Project API key",
    authType: AuditLogAuthType.ProjectToken,
    source: null,
    agent: null,
    actor: null,
  },
  {
    __typename: "AuditLogEntry",
    id: "1",
    date: "2026-12-03T08:00:00.000Z",
    action: "member.removed",
    summary: "removed Grace Hopper (grace) from the team",
    actorName: "Argos",
    authType: null,
    source: null,
    agent: null,
    actor: null,
  },
] satisfies Entry[];

const actors = [
  { __typename: "User", id: "1", name: "Jane Doe", slug: "jane" },
  { __typename: "User", id: "2", name: null, slug: "john" },
] satisfies ComponentProps<typeof AuditLogCard>["actors"];

const noFilters = {
  action: null,
  actor: null,
  period: null,
  from: null,
  to: null,
};

const meta = {
  title: "Containers/TeamAuditLog",
  component: AuditLogCard,
  args: {
    entries,
    hasNextPage: true,
    actors,
    filters: noFilters,
    onFiltersChange: () => {},
    onLoadMore: () => {},
  },
} satisfies Meta<typeof AuditLogCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Entries: Story = {};

export const LastPage: Story = {
  args: { hasNextPage: false },
};

export const Empty: Story = {
  args: { entries: [], hasNextPage: false, actors: [] },
};

export const NoMatch: Story = {
  args: {
    entries: [],
    hasNextPage: false,
    filters: { ...noFilters, action: "team.deleted", actor: "1" },
  },
};

export const CustomRange: Story = {
  args: {
    filters: {
      ...noFilters,
      period: "custom",
      from: new Date("2026-11-01T00:00:00.000Z"),
      to: new Date("2026-12-01T00:00:00.000Z"),
    },
  },
};
