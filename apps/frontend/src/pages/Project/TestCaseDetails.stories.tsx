import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { TestCaseOutcome } from "@/gql/graphql";

import { getWave } from "./storyWave";
import { TestCaseDetails } from "./TestCaseDetails";

type TestCase = ComponentProps<typeof TestCaseDetails>["testCase"];
type Execution = TestCase["executions"]["edges"][number];

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAY_COUNT = 90;
const LAST_DAY = Date.UTC(2026, 11, 16);

const NO_RUNS = {
  passedCount: 0,
  failedCount: 0,
  flakyCount: 0,
  meanDurationMs: null,
};

type DayResults = Omit<TestCase["days"][number], "date" | "runCount">;

function withRunCount<T extends DayResults>(day: T) {
  return {
    ...day,
    runCount: day.passedCount + day.failedCount + day.flakyCount,
  };
}

/** The days of a test that gets slower on day 60, and rests on weekends. */
function buildDays(durationMs: number, ranFrom = 0): TestCase["days"] {
  return Array.from({ length: DAY_COUNT }, (_, index) => {
    const date = new Date(LAST_DAY - (DAY_COUNT - 1 - index) * DAY);
    const isWeekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    return withRunCount({
      __typename: "TestCaseDay",
      date: date.toISOString().slice(0, 10),
      ...(isWeekend || index < ranFrom
        ? NO_RUNS
        : {
            passedCount: Math.round(14 + getWave(index) * 6),
            failedCount: index % 23 === 4 ? 2 : 0,
            flakyCount: Math.max(0, Math.round(getWave(index + 3) * 3)),
            meanDurationMs: Math.round(
              durationMs *
                (1 + getWave(index) * 0.08) *
                (index >= 60 ? 1.35 : 1),
            ),
          }),
    });
  });
}

/** The totals the server adds up from these days. */
function getTotals(days: TestCase["days"]): TestCase["totals"] {
  const sum = (pick: (day: TestCase["days"][number]) => number) =>
    days.reduce((total, day) => total + pick(day), 0);
  const runCount = sum((day) => day.runCount);
  const passedCount = sum((day) => day.passedCount);
  const failedCount = sum((day) => day.failedCount);
  const flakyCount = sum((day) => day.flakyCount);
  const getRate = (count: number) => (runCount > 0 ? count / runCount : null);
  return {
    __typename: "TestCaseTotals",
    runCount,
    failedCount,
    flakyCount,
    failureRate: getRate(failedCount),
    flakyRate: getRate(flakyCount),
    meanDurationMs:
      passedCount > 0
        ? Math.round(
            sum((day) => (day.meanDurationMs ?? 0) * day.passedCount) /
              passedCount,
          )
        : null,
  };
}

const OUTCOMES = [
  TestCaseOutcome.Passed,
  TestCaseOutcome.Passed,
  TestCaseOutcome.Flaky,
  TestCaseOutcome.Passed,
  TestCaseOutcome.Failed,
  TestCaseOutcome.Passed,
  TestCaseOutcome.Skipped,
];

const ATTEMPTS: Record<TestCaseOutcome, number> = {
  [TestCaseOutcome.Passed]: 1,
  [TestCaseOutcome.Failed]: 3,
  [TestCaseOutcome.Flaky]: 2,
  [TestCaseOutcome.Skipped]: 1,
};

const BRANCHES = [
  "main",
  "feat/checkout",
  "renovate/major-react-monorepo-and-everything-that-depends-on-it",
];

function buildExecutions(durationMs: number, suites: string[]): Execution[] {
  return Array.from({ length: 12 }, (_, index) => {
    const outcome = OUTCOMES[index % OUTCOMES.length] ?? TestCaseOutcome.Passed;
    const attempts = ATTEMPTS[outcome];
    return {
      __typename: "TestCaseExecution",
      id: `1-${index}-0`,
      createdAt: new Date(
        LAST_DAY + 9 * HOUR - index * 3.4 * HOUR,
      ).toISOString(),
      outcome,
      attempts,
      durationMs: Math.round(
        durationMs * attempts * (1.35 + getWave(index) * 0.1),
      ),
      suite: suites[index % suites.length] ?? "e2e",
      branch: BRANCHES[index % BRANCHES.length] ?? "main",
      commit: (0xa1b2c3d + index * 7919).toString(16).padEnd(40, "0"),
      ciProvider: "github-actions",
      runId: String(9_120_448_210 - index * 1204),
      runAttempt: 1,
    };
  });
}

function buildTestCase(input: {
  durationMs: number;
  values?: Partial<TestCase>;
}): TestCase {
  const { durationMs, values } = input;
  const suites = values?.suites ?? ["e2e"];
  const testCase: Omit<TestCase, "totals"> = {
    __typename: "TestCase",
    id: "1",
    file: "tests/checkout.spec.ts",
    titlePath: ["Checkout", "completes a purchase with a saved card"],
    variant: "chromium",
    suites,
    days: buildDays(durationMs),
    executions: {
      __typename: "TestCaseExecutionConnection",
      pageInfo: { __typename: "PageInfo", hasNextPage: true },
      edges: buildExecutions(durationMs, suites),
    },
    ...values,
  };
  return { ...testCase, totals: getTotals(testCase.days) };
}

const noExecutions: TestCase["executions"] = {
  __typename: "TestCaseExecutionConnection",
  pageInfo: { __typename: "PageInfo", hasNextPage: false },
  edges: [],
};

const meta = {
  title: "Pages/Project/TestCaseDetails",
  component: TestCaseDetails,
  // Argos doesn't wait in a story for the charts the page loads lazily.
  loaders: [() => import("./TestCaseCharts")],
  args: {
    testCase: buildTestCase({ durationMs: 12 * SECOND }),
    repository: {
      __typename: "GithubRepository",
      id: "1",
      url: "https://github.com/acme/storefront",
    },
    testInsightsURL: "/acme/storefront/test-insights",
    outcome: null,
    onOutcomeChange: () => {},
    isUpdating: false,
    onLoadMore: () => {},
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
} satisfies Meta<typeof TestCaseDetails>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Test: Story = {};

export const Phone: Story = {
  parameters: { viewport: { defaultViewport: 375 } },
};

/** Two suites run it: each run says which. */
export const File: Story = {
  args: {
    testCase: buildTestCase({
      durationMs: 96 * SECOND,
      values: {
        titlePath: [],
        suites: ["e2e", "nightly"],
      },
    }),
  },
};

/** A unit test that takes milliseconds and never fails, with no repository. */
export const NeverFails: Story = {
  args: {
    repository: null,
    testCase: buildTestCase({
      durationMs: 41,
      values: {
        file: "src/cart/discount.test.ts",
        titlePath: ["applyDiscount", "rounds to the cent"],
        variant: null,
        suites: ["unit"],
        days: buildDays(41).map((day) =>
          withRunCount({ ...day, failedCount: 0, flakyCount: 0 }),
        ),
        executions: {
          ...noExecutions,
          edges: buildExecutions(41, ["unit"]).filter(
            (execution) => execution.outcome === TestCaseOutcome.Passed,
          ),
        },
      },
    }),
  },
};

/** A test that has never passed on its first attempt has no duration. */
export const AlwaysFails: Story = {
  args: {
    testCase: buildTestCase({
      durationMs: 12 * SECOND,
      values: {
        days: buildDays(0, DAY_COUNT - 12).map((day) =>
          withRunCount({
            ...day,
            passedCount: 0,
            flakyCount: 0,
            failedCount: day.passedCount,
            meanDurationMs: null,
          }),
        ),
        executions: {
          ...noExecutions,
          edges: buildExecutions(12 * SECOND, ["e2e"]).filter(
            (execution) => execution.outcome === TestCaseOutcome.Failed,
          ),
        },
      },
    }),
  },
};

/** The day the test was added: points, with no line to go through them. */
export const FirstDay: Story = {
  args: {
    testCase: buildTestCase({
      durationMs: 12 * SECOND,
      values: {
        days: buildDays(12 * SECOND, DAY_COUNT - 1),
        executions: {
          ...noExecutions,
          edges: buildExecutions(12 * SECOND, ["e2e"]).slice(0, 2),
        },
      },
    }),
  },
};

export const LongTitle: Story = {
  args: {
    testCase: buildTestCase({
      durationMs: 12 * SECOND,
      values: {
        file: "packages/applications/storefront/tests/end-to-end/checkout/payment-methods/saved-cards.spec.ts",
        titlePath: [
          "Checkout of a returning customer with several saved cards",
          "When the default card has expired since the last order",
          "asks for another card, keeps the cart and its discount codes, then completes the purchase once the bank has confirmed the payment with a second factor",
        ],
      },
    }),
  },
};

/** No run has the result filtered on. */
export const NoRunOfResult: Story = {
  args: {
    outcome: TestCaseOutcome.Skipped,
    testCase: buildTestCase({
      durationMs: 12 * SECOND,
      values: { executions: noExecutions },
    }),
  },
};

/** It was deleted or renamed more than 90 days ago. */
export const NoRuns: Story = {
  args: {
    testCase: buildTestCase({
      durationMs: 0,
      values: {
        days: buildDays(0, DAY_COUNT),
        executions: noExecutions,
      },
    }),
  },
};
