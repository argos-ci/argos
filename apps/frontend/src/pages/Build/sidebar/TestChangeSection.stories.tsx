import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { UserType } from "@/gql/graphql";

import { ChangeCard } from "./TestChangeSection";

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
} satisfies ComponentProps<typeof ChangeCard>["ignoredBy"];

const meta = {
  title: "Build/ChangeCard",
  component: ChangeCard,
  decorators: [
    (Story) => (
      <div className="w-80 p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    occurrences: 1,
    total: 29,
    ignored: false,
    ignoredBy: null,
    href: "/",
  },
} satisfies Meta<typeof ChangeCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SeenOnce: Story = {};

export const NotSeen: Story = { args: { occurrences: 0 } };

export const NoBuilds: Story = { args: { occurrences: 0, total: 0 } };

export const Flaky: Story = { args: { occurrences: 13 } };

export const FlakyIgnored: Story = {
  args: { occurrences: 13, ignored: true, ignoredBy: jane },
};
