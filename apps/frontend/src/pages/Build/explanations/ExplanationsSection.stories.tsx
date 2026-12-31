import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ChangeExplanationVerdict } from "@/gql/graphql";

import type { ChangesReview } from "./explanations";
import { ExplanationsCard } from "./ExplanationsSection";
import { createStoryExplanation } from "./storyExplanations";

type Entry = ComponentProps<typeof ExplanationsCard>["explanations"][number];

const picture = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="80"><rect width="128" height="80" fill="#eef2ff"/><rect width="28" height="80" fill="#312e81"/><rect x="38" y="12" width="80" height="24" rx="4" fill="#a5b4fc"/></svg>',
)}`;

function createChanges(input: {
  names: string[];
  review?: Partial<ChangesReview> | null;
  loaded?: boolean;
}): Entry["changes"] {
  const { names, review, loaded = true } = input;
  const diffs = names.map((name) => ({
    id: name,
    diff: loaded
      ? {
          __typename: "ScreenshotDiff" as const,
          name,
          baseScreenshot: null,
          compareScreenshot: {
            __typename: "Screenshot" as const,
            id: name,
            url: picture,
            contentType: name.endsWith(".md") ? "text/markdown" : "image/png",
          },
        }
      : null,
  }));
  return {
    diffs,
    review:
      review === null
        ? null
        : { pendingDiffIds: names, hasRejection: false, ...review },
    onOpen: fn(),
  };
}

const expected = createStoryExplanation({ id: "1" });
const unsure = createStoryExplanation({
  id: "2",
  verdict: ChangeExplanationVerdict.Unsure,
  reason: "Text fields are 5 px narrower. Cause not found.",
});
const unexpected = createStoryExplanation({
  id: "3",
  verdict: ChangeExplanationVerdict.Unexpected,
  reason:
    "The submit button overlaps the total on phones. Nothing in this pull request should move it.",
});

const toolbarNames = ["toolbar", "menu", "dialog", "tooltip", "select"];

const meta = {
  title: "Pages/Build/ExplanationsCard",
  component: ExplanationsCard,
  args: {
    repoUrl: "https://github.com/acme/shop",
    onApprove: fn(),
    unexplained: createChanges({ names: ["checkout.md", "cart"] }),
    explanations: [
      {
        item: unexpected,
        sourceHref: null,
        changes: createChanges({ names: ["checkout-phone"] }),
      },
      {
        item: unsure,
        sourceHref: null,
        changes: createChanges({ names: ["text-input", "search-input"] }),
      },
      {
        item: expected,
        sourceHref: null,
        changes: createChanges({ names: toolbarNames }),
      },
    ],
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExplanationsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ToReview: Story = {};

export const Reviewed: Story = {
  args: {
    unexplained: null,
    explanations: [
      {
        item: unsure,
        sourceHref: null,
        changes: createChanges({
          names: ["text-input", "search-input"],
          review: { pendingDiffIds: [], hasRejection: true },
        }),
      },
      {
        item: expected,
        sourceHref: null,
        changes: createChanges({
          names: toolbarNames,
          review: { pendingDiffIds: [] },
        }),
      },
    ],
  },
};

/** Without the review permission, or signed out on a public project. */
export const ReadOnly: Story = {
  args: {
    unexplained: null,
    explanations: [
      {
        item: expected,
        sourceHref: null,
        changes: createChanges({ names: toolbarNames, review: null }),
      },
    ],
  },
};

export const CarriedOver: Story = {
  args: {
    unexplained: null,
    explanations: [
      {
        item: expected,
        sourceHref: "/acme/shop/builds/128/overview",
        changes: createChanges({ names: toolbarNames }),
      },
    ],
  },
};

/** A person can explain changes too, and many of them at once. */
export const LongReasonAndManyChanges: Story = {
  args: {
    unexplained: null,
    explanations: [
      {
        item: createStoryExplanation({
          id: "4",
          agent: null,
          reason:
            "The design system moves to Inter 4, so every text is redrawn. Letters are a little narrower, which wraps some headings one word later.\n\nSee https://github.com/acme/shop/pull/3062 for the measurements, and `packages/design-system/src/typography/font-face.css` for the change itself.",
        }),
        sourceHref: null,
        changes: createChanges({
          names: Array.from({ length: 24 }, (_, index) => `story-${index}`),
        }),
      },
    ],
  },
};

export const SnapshotsLoading: Story = {
  args: {
    unexplained: null,
    explanations: [
      {
        item: unsure,
        sourceHref: null,
        changes: createChanges({
          names: ["text-input", "search-input"],
          review: null,
          loaded: false,
        }),
      },
    ],
  },
};
