import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent } from "storybook/test";

import { openOverlayParameters, OverlayStage } from "@/ui/storyOverlay";

import { ZoomerSyncProvider } from "../Zoomer";
import { ViewMenu } from "./ViewMenu";

const meta = {
  title: "Build/ViewMenu",
  component: ViewMenu,
  decorators: [
    (Story) => (
      <ZoomerSyncProvider id="story">
        <Story />
      </ZoomerSyncProvider>
    ),
  ],
  args: { blendEnabled: true },
} satisfies Meta<typeof ViewMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  parameters: openOverlayParameters,
  render: (args) => (
    <OverlayStage>
      <ViewMenu {...args} />
    </OverlayStage>
  ),
  play: async () => {
    await userEvent.click(screen.getByRole("button", { name: /^View mode:/ }));
    await expect(
      await screen.findByRole("listbox", { name: "View mode" }),
    ).toBeVisible();
  },
};

/** An added snapshot: no baseline to show, and nothing to blend. */
export const OpenWithOneSide: Story = {
  ...Open,
  args: { blendEnabled: false, soleSide: "changes" },
};
