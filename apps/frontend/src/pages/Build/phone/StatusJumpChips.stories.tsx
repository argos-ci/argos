import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { StatusJumpChips } from "./StatusJumpChips";

const meta = {
  title: "Build/StatusJumpChips",
  component: StatusJumpChips,
  args: {
    stats: {
      failure: 0,
      changed: 6,
      added: 8,
      removed: 2,
      unchanged: 4,
      retryFailure: 0,
      ignored: 0,
    },
    isSubsetBuild: false,
    onJump: fn(),
  },
  // On the sheet's gray, as the snapshot list draws it.
  render: (args) => (
    <div className="bg-subtle w-max p-4">
      <StatusJumpChips {...args} />
    </div>
  ),
} satisfies Meta<typeof StatusJumpChips>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const EveryStatus: Story = {
  args: {
    stats: {
      failure: 12,
      changed: 148,
      added: 23,
      removed: 8,
      unchanged: 1240,
      retryFailure: 3,
      ignored: 17,
    },
  },
};
