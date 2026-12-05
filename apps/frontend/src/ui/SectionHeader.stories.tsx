import type { Meta, StoryObj } from "@storybook/react-vite";

import { SectionHeader } from "./SectionHeader";

const meta = {
  title: "UI/SectionHeader",
  component: SectionHeader,
} satisfies Meta<typeof SectionHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    title: "By channel",
    description:
      "The campaign or site that first brought each signup, from the link they landed on.",
  },
};

export const LongDescription: Story = {
  args: {
    title: "Self-reported",
    description:
      "What signups answered when asked where they heard about Argos. It catches word of mouth and AI assistants that leave no trace in the link.",
  },
  render: (args) => (
    <div className="max-w-md">
      <SectionHeader {...args} />
    </div>
  ),
};
