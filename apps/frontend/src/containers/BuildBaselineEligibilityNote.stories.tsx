import type { Meta, StoryObj } from "@storybook/react-vite";

import { BuildBaselineIneligibilityReason } from "@/gql/graphql";

import { BuildBaselineEligibilityNote } from "./BuildBaselineEligibilityChip";

const meta = {
  title: "Containers/BuildBaselineEligibilityNote",
  component: BuildBaselineEligibilityNote,
  decorators: [
    (Story) => (
      <div className="max-w-sm p-2 text-sm">
        <Story />
      </div>
    ),
  ],
  args: {
    build: {
      __typename: "Build",
      baselineEligibility: {
        __typename: "BuildBaselineEligibility",
        eligible: true,
        reasons: [],
      },
    },
  },
} satisfies Meta<typeof BuildBaselineEligibilityNote>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Eligible: Story = {};

export const NotEligible: Story = {
  args: {
    build: {
      __typename: "Build",
      baselineEligibility: {
        __typename: "BuildBaselineEligibility",
        eligible: false,
        reasons: [
          BuildBaselineIneligibilityReason.TestsFailed,
          BuildBaselineIneligibilityReason.Subset,
        ],
      },
    },
  },
};
