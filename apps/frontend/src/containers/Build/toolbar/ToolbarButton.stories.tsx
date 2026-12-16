import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FlagOffIcon,
  LocateFixedIcon,
} from "lucide-react";

import {
  FramedToolbar,
  ToolbarButton,
  ToolbarButtonGroup,
} from "./ToolbarButton";

const meta = {
  title: "Build/ToolbarButton",
  component: ToolbarButton,
  render: () => (
    <>
      <ToolbarButtonGroup>
        <ToolbarButton iconOnly aria-label="Previous change">
          <ChevronLeftIcon />
        </ToolbarButton>
        <ToolbarButton iconOnly aria-label="Highlight changes" aria-pressed>
          <LocateFixedIcon />
        </ToolbarButton>
        <ToolbarButton iconOnly aria-label="Next change">
          <ChevronRightIcon />
        </ToolbarButton>
      </ToolbarButtonGroup>
      <ToolbarButton iconOnly aria-label="Ignore change" disabled>
        <FlagOffIcon />
      </ToolbarButton>
    </>
  ),
} satisfies Meta<typeof ToolbarButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TopBar: Story = {
  decorators: [
    (Story) => (
      <div className="flex items-center gap-3">
        <Story />
      </div>
    ),
  ],
};

export const Framed: Story = {
  decorators: [
    (Story) => (
      <FramedToolbar className="w-fit">
        <Story />
      </FramedToolbar>
    ),
  ],
};
