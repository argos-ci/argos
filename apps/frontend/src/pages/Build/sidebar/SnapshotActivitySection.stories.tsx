import type { Meta, StoryObj } from "@storybook/react-vite";

import { SnapshotCreatedItem } from "@/containers/Test/SnapshotCreatedItem";
import { Activity } from "@/ui/Activity";
import { jane } from "@/ui/storyUsers";

import { ChangeTrailItem } from "./ActivityRows";
import { SnapshotActivityCard } from "./SnapshotActivitySection";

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
