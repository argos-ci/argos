import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "@/ui/Button";

import {
  DisabledBuildReviewButton,
  ReviewButtonLabel,
} from "./BuildReviewButton";

const meta = {
  title: "Pages/Build/BuildReviewButton",
  component: ReviewButtonLabel,
  args: { reviewed: 3, toReview: 16 },
  render: (args) => (
    <Button>
      <ReviewButtonLabel {...args} />
    </Button>
  ),
} satisfies Meta<typeof ReviewButtonLabel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NotStarted: Story = { args: { reviewed: 0 } };

export const InProgress: Story = {};

export const Complete: Story = { args: { reviewed: 16 } };

export const LargeBuild: Story = { args: { reviewed: 248, toReview: 1204 } };

export const Disabled: Story = {
  render: () => <DisabledBuildReviewButton tooltip="No changes to review" />,
};
