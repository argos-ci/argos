import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent } from "storybook/test";

import { openOverlayParameters, OverlayStage } from "@/ui/storyOverlay";

import { SnapshotStatusMenu } from "./SnapshotStatusMenu";

const meta = {
  title: "Build/SnapshotStatusMenu",
  component: SnapshotStatusMenu,
  args: {
    stats: {
      total: 20,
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
} satisfies Meta<typeof SnapshotStatusMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  parameters: openOverlayParameters,
  render: (args) => (
    <OverlayStage>
      <SnapshotStatusMenu {...args} />
    </OverlayStage>
  ),
  play: async () => {
    await userEvent.click(screen.getByRole("button", { name: /snapshot/ }));
    await expect(
      await screen.findByRole("listbox", { name: "Jump to a status" }),
    ).toBeVisible();
  },
};

export const OpenWithEveryStatus: Story = {
  ...Open,
  args: {
    stats: {
      total: 1451,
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

/** What a subset build did not upload was skipped, so nothing is removed. */
export const OpenOnSubsetBuild: Story = {
  ...Open,
  args: { isSubsetBuild: true },
};
