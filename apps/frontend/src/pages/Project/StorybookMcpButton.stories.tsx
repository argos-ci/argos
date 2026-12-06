import type { Meta, StoryObj } from "@storybook/react-vite";

import { openOverlayParameters, OverlayStage } from "@/ui/storyOverlay";

import { StorybookMcpButton } from "./StorybookMcpButton";

const meta = {
  title: "Pages/Project/StorybookMcpButton",
  component: StorybookMcpButton,
  args: { url: "https://web-main-acme.argos-ci.live/mcp" },
} satisfies Meta<typeof StorybookMcpButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  parameters: openOverlayParameters,
  render: (args) => (
    <OverlayStage className="justify-start">
      <StorybookMcpButton {...args} defaultOpen />
    </OverlayStage>
  ),
};

export const LongUrl: Story = {
  parameters: openOverlayParameters,
  args: {
    url: "https://design-system-feature-very-long-branch-name-for-a-new-component-acme.argos-ci.live/mcp",
  },
  render: Open.render,
};
