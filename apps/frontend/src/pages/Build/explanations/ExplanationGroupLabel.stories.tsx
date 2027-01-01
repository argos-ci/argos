import type { Meta, StoryObj } from "@storybook/react-vite";

import { ChangeExplanationVerdict } from "@/gql/graphql";

import { ExplanationGroupLabel } from "./ExplanationGroupLabel";

const meta = {
  title: "Pages/Build/ExplanationGroupLabel",
  component: ExplanationGroupLabel,
  decorators: [
    (Story) => (
      // The room a header of the snapshot list leaves it.
      <div className="flex w-56 p-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExplanationGroupLabel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Unexpected: Story = {
  args: {
    explanation: {
      verdict: ChangeExplanationVerdict.Unexpected,
      reason: "The submit button overlaps the total on phones.",
    },
  },
};

export const Unsure: Story = {
  args: {
    explanation: {
      verdict: ChangeExplanationVerdict.Unsure,
      reason: "Cause not found.",
    },
  },
};

export const Expected: Story = {
  args: {
    explanation: {
      verdict: ChangeExplanationVerdict.Expected,
      reason:
        "`tokens.css` no longer falls back to the system font.\n\nSymbols now render in Inter.",
    },
  },
};

export const Unexplained: Story = { args: { explanation: null } };
