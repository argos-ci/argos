import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { TestResolutionStatus, UserType } from "@/gql/graphql";
import { Activity } from "@/ui/Activity";
import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Modal } from "@/ui/Modal";
import { openOverlayParameters } from "@/ui/storyOverlay";
import { StoryTitle } from "@/ui/StoryTitle";

import {
  ResolveInCommitDialog,
  TestResolutionActions,
  TestResolutionActivityItem,
  TestResolutionChip,
} from "./TestResolution";

type Trail = ComponentProps<typeof TestResolutionActivityItem>["trail"];

const TEST_ID = "WEB-XF23D";

const jane = {
  __typename: "User",
  id: "1",
  name: "Jane Doe",
  slug: "jane",
  avatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#7c3aed",
    initial: "J",
  },
  lastSeenAt: null,
  timezone: null,
  role: null,
  type: UserType.User,
} satisfies Trail["user"];

const argos = {
  ...jane,
  id: "2",
  name: "Argos",
  slug: "argos",
  avatar: { ...jane.avatar, initial: "A" },
  type: UserType.Bot,
} satisfies Trail["user"];

const resolved = {
  __typename: "AuditTrail",
  id: "1",
  date: "2026-12-01T09:00:00.000Z",
  action: "test.resolved",
  commit: null,
  pullRequest: null,
  build: null,
  changeRate: null,
  user: jane,
} satisfies Trail;

const pullRequest = {
  __typename: "TestResolutionPullRequest",
  number: 1234,
  url: "https://github.com/acme/web/pull/1234",
} satisfies Trail["pullRequest"];

const trails: { title: string; trail: Trail }[] = [
  { title: "Resolved from now on", trail: resolved },
  {
    title: "Resolved in a commit",
    trail: { ...resolved, commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b" },
  },
  {
    title: "Resolved with a pull request",
    trail: {
      ...resolved,
      commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      pullRequest,
    },
  },
  {
    // The author of the pull request has no Argos account.
    title: "Resolved with a pull request, no author",
    trail: {
      ...resolved,
      commit: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      pullRequest,
      user: argos,
    },
  },
  { title: "Unresolved", trail: { ...resolved, action: "test.unresolved" } },
  {
    title: "Regressed on a recurring change",
    trail: {
      ...resolved,
      action: "test.regressed",
      user: argos,
      build: { __typename: "Build", id: "42", number: 42 },
    },
  },
  {
    title: "Regressed on its change rate",
    trail: {
      ...resolved,
      action: "test.regressed",
      user: argos,
      build: { __typename: "Build", id: "42", number: 42 },
      changeRate: {
        __typename: "TestChangeRate",
        changes: 4,
        builds: 11,
        previousChanges: 9,
        previousBuilds: 30,
      },
    },
  },
];

const meta = {
  title: "Containers/TestResolution",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Chips: Story = {
  render: () => (
    <div className="flex gap-2">
      <TestResolutionChip status={TestResolutionStatus.Resolved} />
      <TestResolutionChip status={TestResolutionStatus.Regressed} />
    </div>
  ),
};

export const Actions: Story = {
  render: () => (
    <div className="flex flex-col items-start">
      {(
        [
          ["Unresolved", null],
          ["Resolved", TestResolutionStatus.Resolved],
          ["Regressed", TestResolutionStatus.Regressed],
        ] as const
      ).map(([title, status]) => (
        <div key={title}>
          <StoryTitle>{title}</StoryTitle>
          <TestResolutionActions
            status={status}
            testId={TEST_ID}
            onResolve={async () => {}}
            onUnresolve={async () => {}}
          />
        </div>
      ))}
    </div>
  ),
};

export const ActivityItems: Story = {
  render: () => (
    <div className="flex max-w-80 flex-col">
      {trails.map((example) => (
        <div key={example.title}>
          <StoryTitle>{example.title}</StoryTitle>
          <Activity>
            <TestResolutionActivityItem
              trail={example.trail}
              accountSlug="acme"
              projectName="web"
            />
          </Activity>
        </div>
      ))}
    </div>
  ),
};

export const ResolveInCommit: Story = {
  parameters: openOverlayParameters,
  render: () => (
    <DialogTrigger defaultOpen>
      <Button variant="secondary">Resolve in a commit…</Button>
      <Modal>
        <ResolveInCommitDialog testId={TEST_ID} onResolve={async () => {}} />
      </Modal>
    </DialogTrigger>
  ),
};
