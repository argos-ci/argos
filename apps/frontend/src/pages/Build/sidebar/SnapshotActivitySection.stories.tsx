import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { UserType } from "@/gql/graphql";
import { Activity } from "@/ui/Activity";

import { ChangeTrailItem, SnapshotCreatedItem } from "./ActivityRows";
import { SnapshotActivityCard } from "./SnapshotActivitySection";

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
} satisfies ComponentProps<typeof ChangeTrailItem>["user"];

const meta = {
  title: "Build/SnapshotActivityCard",
  component: SnapshotActivityCard,
  decorators: [
    (Story) => (
      <div className="w-80 p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    otherCommentCount: 0,
    buildHref: "/",
    children: (
      <Activity>
        <SnapshotCreatedItem date="2025-01-02T09:00:00.000Z" />
      </Activity>
    ),
  },
} satisfies Meta<typeof SnapshotActivityCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoOtherComment: Story = {};

export const OneOtherComment: Story = { args: { otherCommentCount: 1 } };

export const OtherComments: Story = { args: { otherCommentCount: 12 } };

export const IgnoredThenUnignored: Story = {
  args: {
    children: (
      <Activity>
        <SnapshotCreatedItem date="2025-01-02T09:00:00.000Z" />
        <ChangeTrailItem
          action="files.ignored"
          user={jane}
          date="2025-01-03T09:00:00.000Z"
        />
        <ChangeTrailItem
          action="files.unignored"
          user={jane}
          date="2025-01-04T09:00:00.000Z"
        />
      </Activity>
    ),
  },
};
