import { lazy } from "react";
import { startOfMonth } from "@argos/util/date";
import {
  ListChecksIcon,
  PlayIcon,
  RefreshCwIcon,
  ScaleIcon,
  TimerIcon,
} from "lucide-react";

import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { ChartCard } from "@/ui/ChartCard";
import { Code } from "@/ui/Code";
import { FilterSelect } from "@/ui/FilterSelect";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIcon,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { StatTile, StatTileGroup } from "@/ui/StatTile";

import { AutomationLibraryIcon } from "../Build/metadata/automationLibrary/AutomationLibraryIcon";
import {
  BalancingGain,
  BalancingPotential,
  checkWouldGain,
} from "./TestInsightsBalancing";
import type { DurationComparison } from "./TestInsightsCharts";
import { TestInsightsEmptyState } from "./TestInsightsEmptyState";
import {
  checkHasBalancedRuns,
  formatDay,
  getDayCount,
  getSuiteSavingMs,
  type ChartSuite,
  type TestSuite,
} from "./TestInsightsSuites";

// Every project page links to this one, so it preloads its route: imported
// statically, recharts would load with each of them.
const RunDurationChart = lazy(() =>
  import("./TestInsightsCharts").then((module) => ({
    default: module.RunDurationChart,
  })),
);
const RecentRunsChart = lazy(() =>
  import("./TestInsightsCharts").then((module) => ({
    default: module.RecentRunsChart,
  })),
);

/**
 * The colors of suites, in the order that tells neighbors apart best, color
 * blindness included. Suites beyond them aren't drawn together.
 */
const SUITE_COLORS = [
  "var(--violet-9)",
  "var(--orange-9)",
  "var(--blue-9)",
  "var(--pink-9)",
  "var(--grass-9)",
] as const;

/**
 * Gives a color to the suites that can be drawn together, the ones with the
 * most runs. It follows names, for a suite to keep its own when another starts
 * to run more.
 */
function colorSuites(suites: TestSuite[]): ChartSuite[] {
  const names = suites
    .slice(0, SUITE_COLORS.length)
    .map((suite) => suite.name)
    .toSorted();
  return suites.map((suite) => ({
    ...suite,
    color: SUITE_COLORS[names.indexOf(suite.name)] ?? SUITE_COLORS[0],
  }));
}

/**
 * The page under its title. Kept free of data fetching, for its stories to
 * render every state.
 */
export function TestInsightsDashboard(props: {
  /** Every suite of the project, the one with the most runs first. */
  suites: TestSuite[];
  /** The name of the suite filtered on, null for all of them. */
  selectedSuite: string | null;
  onSelectedSuiteChange: (suite: string | null) => void;
  /** The tests of the selected suite, which load on their own. */
  rankings: React.ReactNode;
}) {
  const { suites, selectedSuite, onSelectedSuiteChange, rankings } = props;

  if (suites.length === 0) {
    return <TestInsightsEmptyState />;
  }

  const shownSuites = colorSuites(suites).filter(
    ({ name }) => selectedSuite === null || name === selectedSuite,
  );

  return (
    <>
      <PageHeader>
        <PageHeaderContent>
          <Heading>Test insights</Heading>
          <PageHeaderHeadline>
            How long your test suites take in CI over the last 30 days, the time
            balancing saves, and the tests that slow them down or fail.
          </PageHeaderHeadline>
        </PageHeaderContent>
        {suites.length > 1 ? (
          <PageHeaderActions>
            <FilterSelect
              aria-label="Suite"
              allLabel="All suites"
              options={suites.map(({ name, framework }) => ({
                value: name,
                label: name,
                icon: (
                  <AutomationLibraryIcon name={framework} className="size-4" />
                ),
              }))}
              value={selectedSuite}
              onChange={onSelectedSuiteChange}
            />
          </PageHeaderActions>
        ) : null}
      </PageHeader>
      {shownSuites.length > 0 ? (
        <>
          <Insights suites={shownSuites} />
          {rankings}
        </>
      ) : (
        <NoRunOfSuite onReset={() => onSelectedSuiteChange(null)} />
      )}
    </>
  );
}

function Insights(props: { suites: ChartSuite[] }) {
  const { suites } = props;
  const namesSuites = suites.length > 1;
  const slowestSuite = getSlowestSuite(suites);
  const balancedSuites = suites.filter(checkHasBalancedRuns);
  const suitesToBalance = suites.filter(checkWouldGain);
  const measuresGain = balancedSuites.length > 0;
  const potential =
    suitesToBalance.length > 0 ? (
      <BalancingPotential
        suites={suitesToBalance}
        namesSuites={namesSuites}
        explainsTestMinutes={!measuresGain}
      />
    ) : null;
  return (
    <div className="flex flex-col gap-4">
      {measuresGain ? (
        <BalancingGain suites={balancedSuites} namesSuites={namesSuites} />
      ) : (
        potential
      )}
      <Tiles suites={suites} />
      {measuresGain ? potential : null}
      {slowestSuite ? (
        <Charts
          suites={suites}
          comparison={
            measuresGain
              ? "withoutBalancing"
              : potential
                ? "withBalancing"
                : null
          }
        />
      ) : (
        <Collecting />
      )}
    </div>
  );
}

function Tiles(props: { suites: ChartSuite[] }) {
  const { suites } = props;
  const runCount = sumOf(suites, (suite) => suite.runCount);
  const testCount = sumOf(suites, (suite) => suite.testCount);
  const flakyTestCount = sumOf(suites, (suite) => suite.flakyTestCount);
  const slowestSuite = getSlowestSuite(suites);
  const gainingSuites = suites.filter((suite) => getSuiteSavingMs(suite) > 0);
  // The gain already gives the median of the suites that balance.
  const showsMedian = !suites.every(checkHasBalancedRuns);
  const showsSaving = gainingSuites.length > 0;
  return (
    <StatTileGroup
      className={
        showsMedian && showsSaving
          ? "sm:grid-cols-2 lg:grid-cols-4"
          : "sm:grid-cols-3"
      }
    >
      {showsSaving ? (
        <StatTile
          icon={ScaleIcon}
          color="success"
          label="Time saved this month"
          value={sumOf(gainingSuites, (suite) => suite.savedThisMonthMs)}
          format="duration"
          hint={`Estimate since ${formatDay(startOfMonth(new Date()))}`}
        />
      ) : null}
      <StatTile
        icon={PlayIcon}
        color="primary"
        label="Test runs"
        value={runCount}
        hint={`${formatAverage(runCount / getDayCount(suites))} avg / day`}
      />
      {showsMedian ? (
        <StatTile
          icon={TimerIcon}
          color="storybook"
          label="Median run duration"
          value={slowestSuite?.medianDurationMs ?? null}
          format="duration"
          hint={
            slowestSuite && suites.length > 1
              ? `${slowestSuite.name}, the slowest suite`
              : "Until the last shard finishes"
          }
        />
      ) : null}
      {showsMedian || showsSaving ? null : (
        <StatTile
          icon={ListChecksIcon}
          color="storybook"
          label="Tests run"
          value={testCount}
          hint={`${formatAverage(testCount / runCount)} avg / run`}
        />
      )}
      <StatTile
        icon={RefreshCwIcon}
        color="warning"
        label="Flaky rate"
        value={testCount > 0 ? flakyTestCount / testCount : null}
        format="percent"
        significantDigits={2}
        hint={
          testCount > 0
            ? `${flakyTestCount.toLocaleString()} of ${testCount.toLocaleString()} passed on a retry`
            : "No test has run yet"
        }
      />
    </StatTileGroup>
  );
}

function formatAverage(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function Charts(props: {
  suites: ChartSuite[];
  comparison: DurationComparison;
}) {
  const { suites, comparison } = props;
  const drawnSuites = suites.slice(0, SUITE_COLORS.length);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title="Run duration"
        description={getDurationDescription({
          suiteCount: suites.length,
          comparison,
        })}
      >
        <RunDurationChart
          suites={drawnSuites}
          // With an estimate per suite, the lines would cross out of reading.
          comparison={suites.length === 1 ? comparison : null}
        />
      </ChartCard>
      <ChartCard
        title="Recent runs"
        description={
          drawnSuites.some((suite) => getSuiteSavingMs(suite) > 0)
            ? "Until the last shard finishes, with the time balancing saved on top."
            : "Until the last shard finishes."
        }
      >
        {drawnSuites.some((suite) => suite.shardedRuns.length > 0) ? (
          <RecentRunsChart suites={drawnSuites} />
        ) : (
          <p className="text-low max-w-60 text-center text-sm text-balance">
            No sharded runs. Runs split with{" "}
            <Code className="whitespace-nowrap">--shard</Code> show up here.
          </p>
        )}
      </ChartCard>
    </div>
  );
}

function getDurationDescription(input: {
  suiteCount: number;
  comparison: DurationComparison;
}) {
  const { suiteCount, comparison } = input;
  if (suiteCount > SUITE_COLORS.length) {
    return `Median per day of the ${SUITE_COLORS.length} suites that run the most. Use the filter to see the others.`;
  }
  if (suiteCount > 1) {
    return comparison
      ? "Median per day of each suite. Select one to see what balancing changes."
      : "Median per day of each suite.";
  }
  switch (comparison) {
    case "withoutBalancing":
      return "Median per day, next to the estimate without balancing.";
    case "withBalancing":
      return "Median per day, next to the estimate with balancing.";
    case null:
      return "Median per day.";
  }
}

function sumOf<T>(items: T[], getValue: (item: T) => number) {
  return items.reduce((sum, item) => sum + getValue(item), 0);
}

/** The one a commit waits for, as CI runs suites side by side. */
function getSlowestSuite(suites: TestSuite[]) {
  return suites
    .flatMap(({ name, medianDurationMs }) =>
      medianDurationMs === null ? [] : [{ name, medianDurationMs }],
    )
    .toSorted((a, b) => b.medianDurationMs - a.medianDurationMs)
    .at(0);
}

function Collecting() {
  return (
    <Card>
      <EmptyState>
        <EmptyStateIcon>
          <TimerIcon strokeWidth={1} />
        </EmptyStateIcon>
        <Heading>Waiting for a complete run</Heading>
        <EmptyStateDescription>
          Argos is receiving your test reports. Durations and charts show up
          once every shard of a run has reported and no test was left out.
        </EmptyStateDescription>
      </EmptyState>
    </Card>
  );
}

function NoRunOfSuite(props: { onReset: () => void }) {
  return (
    <EmptyState>
      <EmptyStateIcon>
        <TimerIcon strokeWidth={1} />
      </EmptyStateIcon>
      <Heading>No test runs</Heading>
      <EmptyStateDescription>
        This suite hasn't run in the last 30 days.
      </EmptyStateDescription>
      <EmptyStateActions>
        <Button onClick={props.onReset}>Show all suites</Button>
      </EmptyStateActions>
    </EmptyState>
  );
}
