import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent } from "storybook/test";

import { openOverlayParameters, OverlayStage } from "@/ui/storyOverlay";

import { ZoomerSyncProvider } from "../Zoomer";
import { DisplayButton } from "./DisplayButton";

const meta = {
  title: "Build/DisplayButton",
  component: DisplayButton,
  decorators: [
    (Story) => (
      <ZoomerSyncProvider id="story">
        <Story />
      </ZoomerSyncProvider>
    ),
  ],
  args: { comments: true, overlay: true },
} satisfies Meta<typeof DisplayButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  parameters: openOverlayParameters,
  render: (args) => (
    <OverlayStage>
      <DisplayButton {...args} />
    </OverlayStage>
  ),
  play: async () => {
    await userEvent.click(
      screen.getByRole("button", { name: "Display settings" }),
    );
    await expect(
      await screen.findByRole("dialog", { name: "Display settings" }),
    ).toBeVisible();
  },
};

export const OpenWithAriaSnapshot: Story = {
  ...Open,
  args: { aria: true },
};

/** An unchanged text snapshot: no comments to draw and no changes to paint. */
export const OpenWithFitOnly: Story = {
  ...Open,
  args: { comments: false, overlay: false },
};
