import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { FreeTestMinutesReason, TestBalancingLimit } from "@/gql/graphql";

import { TestMinutesSuiteList, TestMinutesUsage } from "./TestMinutesUsage";

type TestMinutes = ComponentProps<typeof TestMinutesUsage>["testMinutes"];
type Suite = ComponentProps<typeof TestMinutesSuiteList>["suites"][number];

const pro: TestMinutes = {
  __typename: "AccountTestMinutes",
  used: 7_240,
  included: 10_000,
  additionalCost: 0,
  charged: true,
  capped: false,
  limitedBy: null,
};

const hobby: TestMinutes = {
  ...pro,
  used: 1_312,
  included: 5_000,
  charged: false,
  capped: true,
};

function suite(
  projectName: string,
  name: string,
  testMinutes: number,
  free: Partial<Record<FreeTestMinutesReason, number>> = {},
): Suite {
  return {
    __typename: "SuiteTestMinutes",
    project: { __typename: "Project", id: projectName, name: projectName },
    suite: name,
    testMinutes,
    freeTestMinutes: Object.values(FreeTestMinutesReason).flatMap((reason) => {
      const minutes = free[reason];
      return minutes === undefined
        ? []
        : [
            {
              __typename: "FreeTestMinutes" as const,
              reason,
              testMinutes: minutes,
            },
          ];
    }),
  };
}

const suites: Suite[] = [
  suite("storefront", "playwright", 6_108, {
    [FreeTestMinutesReason.FirstRuns]: 412,
  }),
  suite("customer-relationship-management-dashboard", "playwright-e2e", 1_132),
  suite("api", "vitest", 0, { [FreeTestMinutesReason.LowGain]: 2_904 }),
  suite("storefront", "storybook", 0, {
    [FreeTestMinutesReason.NotBalanced]: 318,
    [FreeTestMinutesReason.FirstRuns]: 96,
  }),
  {
    __typename: "SuiteTestMinutes",
    project: null,
    suite: null,
    testMinutes: 0,
    freeTestMinutes: [
      {
        __typename: "FreeTestMinutes",
        reason: FreeTestMinutesReason.NotBalanced,
        testMinutes: 54,
      },
    ],
  },
];

const meta = {
  title: "Containers/TestMinutesUsage",
  component: TestMinutesUsage,
  decorators: [
    (Story) => (
      <div className="w-160">
        <Story />
      </div>
    ),
  ],
  args: {
    testMinutes: pro,
    currency: "usd",
    periodEndDate: "2026-02-01T00:00:00.000Z",
    children: null,
  },
} satisfies Meta<typeof TestMinutesUsage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WithinThePlan: Story = {};

export const BeyondThePlan: Story = {
  args: { testMinutes: { ...pro, used: 24_310, additionalCost: 21.46 } },
};

export const SpendLimitReached: Story = {
  args: {
    testMinutes: {
      ...pro,
      used: 24_310,
      additionalCost: 21.46,
      limitedBy: TestBalancingLimit.SpendLimit,
    },
  },
};

export const Hobby: Story = {
  args: { testMinutes: hobby },
};

export const HobbyLimitReached: Story = {
  args: {
    testMinutes: {
      ...hobby,
      used: 5_004,
      limitedBy: TestBalancingLimit.IncludedTestMinutes,
    },
  },
};

export const NotCharged: Story = {
  args: {
    testMinutes: { ...pro, used: 184_220, included: 120_000, charged: false },
  },
};

export const NoneIncluded: Story = {
  args: {
    testMinutes: { ...pro, used: 184_220, included: null, charged: false },
  },
};

export const BySuite: Story = {
  args: {
    children: (
      <div className="text-sm">
        <TestMinutesSuiteList suites={suites} />
      </div>
    ),
  },
};

export const NoSuite: Story = {
  args: {
    testMinutes: { ...pro, used: 0 },
    children: (
      <div className="text-sm">
        <TestMinutesSuiteList suites={[]} />
      </div>
    ),
  },
};
