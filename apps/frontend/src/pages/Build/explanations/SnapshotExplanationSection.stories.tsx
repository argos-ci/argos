import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ChangeExplanationVerdict } from "@/gql/graphql";

import { ExplanationCard, UnexplainedCard } from "./SnapshotExplanationSection";
import { createStoryExplanation } from "./storyExplanations";

const meta = {
  title: "Pages/Build/ExplanationCard",
  component: ExplanationCard,
  args: {
    item: createStoryExplanation({ id: "1" }),
    sourceHref: null,
    pendingDiffIds: ["1", "2", "3", "4", "5", "6", "7"],
    onApprove: fn(),
    repoUrl: "https://github.com/acme/shop",
  },
  decorators: [
    (Story) => (
      // The width of the build's sidebar.
      <div className="w-80 p-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExplanationCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Expected: Story = {};

/** Alone, a change is approved with the button under the snapshot. */
export const ExpectedAlone: Story = { args: { pendingDiffIds: ["1"] } };

export const Unsure: Story = {
  args: {
    item: createStoryExplanation({
      id: "2",
      verdict: ChangeExplanationVerdict.Unsure,
      reason: "Text fields are 5 px narrower. Cause not found.",
    }),
  },
};

export const Unexpected: Story = {
  args: {
    item: createStoryExplanation({
      id: "3",
      verdict: ChangeExplanationVerdict.Unexpected,
      reason: "The submit button overlaps the total on phones.",
    }),
  },
};

export const CarriedOver: Story = {
  args: {
    sourceHref: "/acme/shop/builds/128/overview",
  },
};

export const Unexplained: Story = { render: () => <UnexplainedCard /> };
