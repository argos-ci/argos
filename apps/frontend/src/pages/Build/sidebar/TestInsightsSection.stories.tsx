import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { SnapshotInsightsCard } from "./TestInsightsSection";

const meta = {
  title: "Build/SnapshotInsightsCard",
  component: SnapshotInsightsCard,
  decorators: [
    (Story) => (
      <div className="w-80 p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    metrics: {
      __typename: "TestMetricData",
      total: 29,
      changes: 1,
      uniqueChanges: 1,
      stability: 0.97,
      consistency: 1,
      flakiness: 0.02,
    },
    isFlaky: false,
    href: "/",
    open: false,
    onOpenChange: fn(),
  },
} satisfies Meta<typeof SnapshotInsightsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Stable: Story = {};

export const StableOpen: Story = { args: { open: true } };

export const NoBuilds: Story = {
  args: {
    metrics: {
      ...meta.args.metrics,
      total: 0,
      changes: 0,
      uniqueChanges: 0,
      stability: 1,
      flakiness: 0,
    },
  },
};

export const Flaky: Story = {
  args: {
    isFlaky: true,
    metrics: {
      ...meta.args.metrics,
      changes: 14,
      uniqueChanges: 2,
      stability: 0.52,
      consistency: 0.07,
      flakiness: 0.71,
    },
  },
};
