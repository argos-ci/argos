import type { Meta, StoryObj } from "@storybook/react-vite";

import { getWave } from "./storyWave";
import { TestInsightsDashboard } from "./TestInsightsDashboard";
import type { TestSuite } from "./TestInsightsSuites";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAY_COUNT = 30;
const LAST_DAY = new Date(2026, 11, 16).getTime();

type SuiteInput = {
  name: string;
  framework: string;
  /** What its runs take balanced. */
  durationMs: number;
  /** What balancing takes off them, 0 for a suite of a single shard. */
  savingMs: number;
  /** The day balancing was turned on, counted from the first one. */
  balancedFrom: number;
  /** The day reports started, the first one by default. */
  ranFrom?: number;
  shardCount?: number;
};

const NO_RUNS = {
  runCount: 0,
  durationMs: null,
  durationWithBalancingMs: null,
  durationWithoutBalancingMs: null,
};

/** The figures of a suite that rests on weekends. */
function buildSuite(input: SuiteInput): TestSuite {
  const isBalanced = input.balancedFrom < DAY_COUNT;
  const isSharded = input.savingMs !== 0;
  const days = Array.from({ length: DAY_COUNT }, (_, index) => {
    const date = new Date(LAST_DAY - (DAY_COUNT - 1 - index) * DAY);
    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
    const balanced = input.durationMs * (1 + getWave(index) * 0.07);
    const notBalanced =
      balanced + input.savingMs * (1 + getWave(index + 4) * 0.2);
    const day = {
      __typename: "TestDayInsights" as const,
      date: date.toISOString(),
    };
    return isWeekend || index < (input.ranFrom ?? 0)
      ? { ...day, ...NO_RUNS }
      : {
          ...day,
          runCount: Math.round(14 + getWave(index) * 6),
          durationMs: Math.round(
            index >= input.balancedFrom ? balanced : notBalanced,
          ),
          durationWithBalancingMs: Math.round(balanced),
          durationWithoutBalancingMs: Math.round(notBalanced),
        };
  });
  const runCount = days.reduce((sum, day) => sum + day.runCount, 0);
  return {
    __typename: "TestSuiteInsights",
    name: input.name,
    framework: input.framework,
    runCount,
    testCount: runCount * 421,
    flakyTestCount: Math.round(runCount * 0.96),
    medianDurationMs:
      input.balancedFrom > DAY_COUNT / 2
        ? input.durationMs + input.savingMs
        : input.durationMs,
    balanced: isBalanced,
    ...getBalancedFigures(input, days),
    savedThisMonthMs: days
      .slice(Math.max(input.balancedFrom, 14))
      .reduce((sum, day) => sum + day.runCount * input.savingMs, 0),
    potentialSavingMs: isBalanced ? 0 : runCount * input.savingMs,
    unbalancedRuns:
      isBalanced || !isSharded
        ? null
        : {
            __typename: "UnbalancedTestRuns",
            count: runCount,
            durationMs: input.durationMs + input.savingMs,
            durationWithBalancingMs: input.durationMs,
            shards: buildShards(input),
          },
    days,
    shardedRuns: isSharded ? buildShardedRuns(input) : [],
  };
}

/** Even when balanced, and as uneven without as balancing saves time. */
function buildShards(input: SuiteInput) {
  const { durationMs, savingMs, shardCount = 4 } = input;
  const unevenness = Math.max(0, savingMs) / (durationMs + savingMs);
  return Array.from({ length: shardCount }, (_, index) => ({
    __typename: "TestShardSplit" as const,
    balancedMs: Math.round(durationMs * (1 + getWave(index) * 0.01)),
    unbalancedMs: Math.round(
      // The second is the longest, and the others are left waiting for it.
      durationMs * (index === 1 ? 1 : 1 - unevenness * (1 + getWave(index))),
    ),
  }));
}

/** The runs of a suite since it balances, and the ones before. */
function getBalancedFigures(input: SuiteInput, days: TestSuite["days"]) {
  const { durationMs, savingMs, balancedFrom } = input;
  const countRuns = (runDays: TestSuite["days"]) =>
    runDays.reduce((sum, day) => sum + day.runCount, 0);
  const start = days[balancedFrom];
  if (!start) {
    return {
      balancedSince: null,
      balancedRuns: null,
      runsBeforeBalancing: null,
    };
  }
  const runCountBefore = countRuns(days.slice(0, balancedFrom));
  return {
    balancedSince: start.date,
    balancedRuns: {
      __typename: "BalancedTestRuns" as const,
      count: countRuns(days.slice(balancedFrom)),
      durationMs,
      durationWithoutBalancingMs: durationMs + savingMs,
      shards: buildShards(input),
    },
    runsBeforeBalancing:
      runCountBefore > 0
        ? {
            __typename: "TestRunsBeforeBalancing" as const,
            count: runCountBefore,
            durationMs: durationMs + savingMs * 0.95,
          }
        : null,
  };
}

function buildShardedRuns(input: SuiteInput): TestSuite["shardedRuns"] {
  const branches = ["main", "feat/checkout", "fix/login-redirect"];
  return Array.from({ length: 30 }, (_, index) => {
    const createdAt = LAST_DAY + 9 * HOUR - (29 - index) * 3.4 * HOUR;
    const balanced =
      createdAt >=
      LAST_DAY - (DAY_COUNT - 1 - input.balancedFrom) * DAY - 2 * HOUR;
    const slowest =
      input.durationMs * (1 + getWave(index) * 0.06) +
      (balanced ? 0 : input.savingMs);
    const spread = balanced
      ? input.durationMs * (0.04 + getWave(index + 2) * 0.02)
      : input.savingMs * (1.6 + getWave(index + 2) * 0.5);
    return {
      __typename: "ShardedTestRun",
      id: `${input.name}-${index}`,
      createdAt: new Date(createdAt).toISOString(),
      branch: branches[index % branches.length] ?? "main",
      commit: (0xa1b2c3d + index * 7919).toString(16).padEnd(40, "0"),
      balanced,
      fastestShardMs: Math.round(slowest - spread),
      slowestShardMs: Math.round(slowest),
      durationWithoutBalancingMs: Math.round(
        slowest +
          (balanced ? input.savingMs * (1 + getWave(index + 4) * 0.2) : 0),
      ),
    };
  });
}

const e2e = {
  name: "e2e",
  framework: "playwright",
  durationMs: 6 * MINUTE,
  savingMs: 94 * SECOND,
  balancedFrom: 0,
};

const unit = {
  name: "unit",
  framework: "vitest",
  durationMs: 2.4 * MINUTE,
  savingMs: 38 * SECOND,
  balancedFrom: DAY_COUNT,
};

const balanced = buildSuite(e2e);
const notBalanced = buildSuite({ ...e2e, balancedFrom: DAY_COUNT });

const meta = {
  title: "Pages/Project/TestInsights",
  component: TestInsightsDashboard,
  // The page loads its charts lazily, and Argos doesn't wait for them in a
  // story: the first one to draw charts would be captured without.
  loaders: [() => import("./TestInsightsCharts")],
  args: {
    suites: [balanced],
    selectedSuite: null,
    onSelectedSuiteChange: () => {},
    // They have stories of their own.
    rankings: null,
  },
  parameters: {
    layout: "fullscreen",
    // A page: fitted to its content, the tiles and the charts would stack.
    viewport: { defaultViewport: 1440 },
    argos: { fitToContent: false },
  },
  decorators: [
    (Story) => (
      <div className="bg-subtle min-h-screen p-10">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TestInsightsDashboard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: { suites: [] } };

/** Reports came in, but no run has all of them yet. */
export const Collecting: Story = {
  args: {
    suites: [
      {
        ...notBalanced,
        runCount: 2,
        testCount: 311,
        flakyTestCount: 1,
        medianDurationMs: null,
        potentialSavingMs: 0,
        unbalancedRuns: null,
        days: notBalanced.days.map((day, index) => ({
          ...day,
          ...NO_RUNS,
          runCount: index === DAY_COUNT - 1 ? 2 : 0,
        })),
        shardedRuns: [],
      },
    ],
  },
};

export const Balanced: Story = {};

/** More shards than bars can be thick for. */
export const ManyShards: Story = {
  args: { suites: [buildSuite({ ...e2e, shardCount: 20 })] },
};

/** Its runs were analyzed before Argos kept how their tests split. */
export const UnknownSplit: Story = {
  args: {
    suites: [
      {
        ...balanced,
        balancedRuns: balanced.balancedRuns && {
          ...balanced.balancedRuns,
          shards: [],
        },
      },
    ],
  },
};

/** Balancing was turned on a few days ago. */
export const RecentlyBalanced: Story = {
  args: { suites: [buildSuite({ ...e2e, balancedFrom: DAY_COUNT - 3 })] },
};

/** Reports started two days ago, and balancing yesterday. */
export const JustBalanced: Story = {
  args: {
    suites: [
      buildSuite({
        ...e2e,
        durationMs: 2.9 * MINUTE,
        ranFrom: DAY_COUNT - 3,
        balancedFrom: DAY_COUNT - 2,
      }),
    ],
  },
};

/** Balancing changes too little to tell, or even costs time. */
export const NoTimeSaved: Story = {
  args: {
    suites: [
      buildSuite({ ...e2e, savingMs: 9 * SECOND }),
      buildSuite({ ...unit, savingMs: -9 * SECOND, balancedFrom: 0 }),
    ],
  },
};

/** The runner's own split was even already: nothing claims a gain. */
export const EvenAlready: Story = {
  args: { suites: [buildSuite({ ...e2e, savingMs: 9 * SECOND })] },
};

export const NotBalanced: Story = { args: { suites: [notBalanced] } };

/** The day reports started: too few runs to say what balancing would save. */
export const FirstDay: Story = {
  args: {
    suites: [
      {
        ...notBalanced,
        runCount: 3,
        testCount: 1263,
        flakyTestCount: 0,
        potentialSavingMs: 3 * e2e.savingMs,
        unbalancedRuns: notBalanced.unbalancedRuns && {
          ...notBalanced.unbalancedRuns,
          count: 3,
        },
        days: notBalanced.days.map((day, index) =>
          index === DAY_COUNT - 1
            ? { ...day, runCount: 3 }
            : { ...day, ...NO_RUNS },
        ),
        shardedRuns: notBalanced.shardedRuns.slice(-3),
      },
    ],
  },
};

/** A single job runs the suite: there is nothing to balance. */
export const NotSharded: Story = {
  args: {
    suites: [buildSuite({ ...e2e, savingMs: 0, balancedFrom: DAY_COUNT })],
  },
};

/** One suite balances, the other could. */
export const TwoSuites: Story = {
  args: { suites: [buildSuite(e2e), buildSuite(unit)] },
};

/** One of two suites: it keeps its color, and gets its estimate back. */
export const FilteredSuite: Story = {
  args: { ...TwoSuites.args, selectedSuite: "unit" },
};

/** More suites than there are colors. */
export const ManySuites: Story = {
  args: {
    suites: [
      buildSuite(e2e),
      buildSuite(unit),
      ...["admin", "api", "components", "legacy"].map((name, index) =>
        buildSuite({
          ...unit,
          name,
          durationMs: (3.4 + index * 0.8) * MINUTE,
          savingMs: 0,
        }),
      ),
    ],
  },
};

/** The filter names a suite that stopped running. */
export const NoRunOfSuite: Story = {
  args: { ...TwoSuites.args, selectedSuite: "legacy" },
};
