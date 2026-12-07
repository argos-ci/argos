import type { Meta, StoryObj } from "@storybook/react-vite";

import { ScreenshotDiffStatus } from "@/gql/graphql";

import { SnapshotStatusChip } from "./SnapshotStatusChip";

const meta = {
  title: "Build/SnapshotStatusChip",
  component: SnapshotStatusChip,
  args: { isSubsetBuild: false },
  // On the stage's gray, as the review screen draws it.
  render: (args) => (
    <div className="bg-ui flex p-4">
      <SnapshotStatusChip {...args} />
    </div>
  ),
} satisfies Meta<typeof SnapshotStatusChip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Added: Story = {
  args: { status: ScreenshotDiffStatus.Added },
};

export const Removed: Story = {
  args: { status: ScreenshotDiffStatus.Removed },
};

/** A subset build did not run the test: the snapshot is skipped. */
export const Skipped: Story = {
  args: { status: ScreenshotDiffStatus.Removed, isSubsetBuild: true },
};

export const Failure: Story = {
  args: { status: ScreenshotDiffStatus.Failure },
};

export const RetryFailure: Story = {
  args: { status: ScreenshotDiffStatus.RetryFailure },
};

export const Unchanged: Story = {
  args: { status: ScreenshotDiffStatus.Unchanged },
};
