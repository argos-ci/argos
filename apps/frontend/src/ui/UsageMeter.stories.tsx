import type { Meta, StoryObj } from "@storybook/react-vite";

import { UsageMeter } from "./UsageMeter";

const meta = {
  title: "UI/UsageMeter",
  component: UsageMeter,
  args: {
    title: "Screenshots",
    total: "12,400 screenshots",
    used: 12_400,
    included: 35_000,
  },
} satisfies Meta<typeof UsageMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithBreakdownAndDetail: Story = {
  args: {
    breakdown: (
      <div className="text-low flex-1 text-sm">2,400 from Storybook</div>
    ),
    children: <p className="text-low text-sm">The period resets in 12 days.</p>,
  },
};

export const OverTheLimit: Story = {
  args: { total: "41,000 screenshots", used: 41_000 },
};

export const WithoutLimit: Story = { args: { included: null } };
