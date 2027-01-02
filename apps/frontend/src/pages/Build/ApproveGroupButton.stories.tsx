import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { PhoneLayoutContext } from "@/containers/Build/PhoneLayout";

import { ApproveGroupButton } from "./ApproveGroupButton";

const meta = {
  title: "Pages/Build/ApproveGroupButton",
  component: ApproveGroupButton,
  args: {
    total: 4,
    pending: 4,
    approved: false,
    hotkeyKeys: [],
    onPress: fn(),
  },
} satisfies Meta<typeof ApproveGroupButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ToReview: Story = {};

export const Approved: Story = {
  args: { pending: 0, approved: true },
};

/** Nothing is left to review and some are rejected, which they stay. */
export const PartlyRejected: Story = {
  args: { pending: 0 },
};

export const ToReviewOnPhone: Story = {
  decorators: [
    (Story) => (
      <PhoneLayoutContext value>
        <Story />
      </PhoneLayoutContext>
    ),
  ],
};
