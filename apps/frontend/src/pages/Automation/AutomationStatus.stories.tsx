import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationStatusControl } from "./AutomationStatus";

const meta = {
  title: "Pages/Automation/AutomationStatusControl",
  component: AutomationStatusControl,
  args: { active: true, onChange: async () => {} },
} satisfies Meta<typeof AutomationStatusControl>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Active: Story = {};

export const Paused: Story = {
  args: { active: false },
};
