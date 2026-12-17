import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent } from "storybook/test";

import { TestCaseKind } from "@/gql/graphql";

import {
  TestInsightsRankings,
  TestInsightsRankingsFallback,
} from "./TestInsightsRankings";

type Rankings = ComponentProps<typeof TestInsightsRankings>["rankings"];
type Ranking = Rankings["flaky"];
type RankedTestCase = Ranking["items"][number];

const SECOND = 1000;

const TITLES = [
  ["Checkout", "completes a purchase with a saved card"],
  ["Checkout", "applies a discount code"],
  ["Checkout", "Guests", "creates an account after the order"],
  ["Login", "redirects to the page asked for"],
  ["Login", "Two-factor authentication", "accepts a recovery code"],
  ["Settings", "invites a member"],
  ["Settings", "transfers the project to another team"],
  ["Search", "keeps filters in the URL"],
  ["uploads an avatar"],
  ["Billing", "downloads the latest invoice"],
  ["Billing", "switches to the yearly plan"],
  ["Notifications", "marks everything as read"],
];

const VARIANTS = ["chromium", "firefox", "webkit"];

function pick<T>(values: T[], index: number): T {
  const value = values[index % values.length];
  if (value === undefined) {
    throw new Error("There is nothing to pick from");
  }
  return value;
}

function buildTest(index: number, stats: Partial<RankedTestCase>) {
  const titlePath = pick(TITLES, index);
  const runCount = 340 - ((index * 37) % 120);
  return {
    __typename: "RankedTestCase",
    testCase: {
      __typename: "TestCase",
      id: String(index + 1),
      kind: TestCaseKind.Test,
      file: `tests/${pick(titlePath, 0).toLowerCase().replaceAll(" ", "-")}.spec.ts`,
      titlePath,
      variant: pick(VARIANTS, Math.floor(index / TITLES.length) + index),
    },
    runCount,
    failedCount: 0,
    flakyCount: 0,
    meanDurationMs: 0,
    durationChange: null,
    lastFailedOn: null,
    lastFlakyOn: null,
    ...stats,
  } satisfies RankedTestCase;
}

function buildRanking(items: RankedTestCase[], totalCount = items.length) {
  return {
    __typename: "TestCaseRanking",
    totalCount,
    items,
  } satisfies Ranking;
}

const CHANGES = [0.42, -0.18, 0.02, 0.07, null, -0.01, 1.3, -0.33, 0, 0.12];

const slowestTests = Array.from({ length: 50 }, (_, index) =>
  buildTest(index, {
    meanDurationMs: Math.round((74 * SECOND) / (1 + index * 0.35)),
    durationChange: pick(CHANGES, index),
  }),
);

const slowestFiles = slowestTests
  .slice(0, 12)
  .map((item, index): RankedTestCase => {
    const [name = ""] = pick(TITLES, index);
    return {
      ...item,
      meanDurationMs: (item.meanDurationMs ?? 0) * 3,
      testCase: {
        ...item.testCase,
        kind: TestCaseKind.File,
        titlePath: [],
        file: `tests/${name.toLowerCase().replaceAll(" ", "-")}-${index + 1}.spec.ts`,
      },
    };
  });

const flakyTests = [41, 12, 12, 5, 3, 1].map((flakyCount, index) =>
  buildTest(index + 2, {
    flakyCount,
    lastFlakyOn: `2026-12-${16 - index * 2}`.replace(/-(\d)$/, "-0$1"),
  }),
);

const failingTests = [310, 9, 2].map((failedCount, index) =>
  buildTest(index + 5, { failedCount, lastFailedOn: `2026-12-${16 - index}` }),
);

const none = buildRanking([]);

const meta = {
  title: "Pages/Project/TestInsightsRankings",
  component: TestInsightsRankings,
  args: {
    rankings: {
      "slowest-files": buildRanking(slowestFiles, 41),
      "slowest-tests": buildRanking(slowestTests, 1421),
      flaky: buildRanking(flakyTests),
      failing: buildRanking(failingTests),
    },
    selectedRanking: "slowest-files",
    onSelectedRankingChange: () => {},
    variants: VARIANTS,
    selectedVariant: null,
    onSelectedVariantChange: () => {},
    isUpdating: false,
  },
  parameters: {
    layout: "fullscreen",
    viewport: { defaultViewport: 1440 },
    argos: { fitToContent: false },
  },
  decorators: [
    (Story) => (
      <div className="bg-subtle min-h-screen p-10 max-md:p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TestInsightsRankings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SlowestFiles: Story = {};

export const SlowestTests: Story = {
  args: { selectedRanking: "slowest-tests" },
};

/** Every test a ranking holds, then how many there are past them. */
export const Expanded: Story = {
  args: { selectedRanking: "slowest-tests" },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Show more" }));
    await expect(canvas.getByText("Top 50 of 1,421 tests")).toBeVisible();
  },
};

export const FlakyTests: Story = { args: { selectedRanking: "flaky" } };

export const FailingTests: Story = { args: { selectedRanking: "failing" } };

export const Phone: Story = {
  args: { selectedRanking: "flaky" },
  parameters: { viewport: { defaultViewport: 375 } },
};

/** Unit tests take milliseconds, and run in a single variant. */
export const UnitTests: Story = {
  args: {
    selectedRanking: "slowest-tests",
    variants: [],
    rankings: {
      "slowest-files": none,
      "slowest-tests": buildRanking(
        [840, 312, 95, 41, 12].map((meanDurationMs, index) => {
          const item = buildTest(index, {
            meanDurationMs,
            durationChange: pick(CHANGES, index),
          });
          return { ...item, testCase: { ...item.testCase, variant: null } };
        }),
      ),
      flaky: none,
      failing: none,
    },
  },
};

export const LongNames: Story = {
  args: {
    selectedRanking: "flaky",
    rankings: {
      "slowest-files": none,
      "slowest-tests": none,
      failing: none,
      flaky: buildRanking(
        flakyTests.slice(0, 2).map((item) => ({
          ...item,
          testCase: {
            ...item.testCase,
            file: "packages/applications/storefront/tests/end-to-end/checkout/payment-methods/saved-cards.spec.ts",
            titlePath: [
              "Checkout of a returning customer with several saved cards",
              "When the default card has expired since the last order",
              "asks for another card, keeps the cart and its discount codes, then completes the purchase once the bank has confirmed the payment with a second factor",
            ],
          },
        })),
      ),
    },
  },
};

/** Reports came in, but nothing passed on its first attempt yet. */
export const NoDurations: Story = {
  args: { rankings: { ...meta.args.rankings, "slowest-files": none } },
};

export const NoFlakyTests: Story = {
  args: {
    selectedRanking: "flaky",
    rankings: { ...meta.args.rankings, flaky: none },
  },
};

/** A variant that stopped running: the filter keeps it, to be lifted. */
export const NoTestOfVariant: Story = {
  args: {
    selectedRanking: "failing",
    selectedVariant: "edge",
    rankings: { ...meta.args.rankings, failing: none },
  },
};

export const Loading: Story = {
  render: () => <TestInsightsRankingsFallback />,
};
