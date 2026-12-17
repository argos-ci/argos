import { lazy, Suspense, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  ArrowLeftIcon,
  CheckIcon,
  MinusIcon,
  PlayIcon,
  RefreshCwIcon,
  TimerIcon,
  XIcon,
} from "lucide-react";

import { graphql, type DocumentType } from "@/gql";
import { TestCaseOutcome } from "@/gql/graphql";
import { Card } from "@/ui/Card";
import { ChartCard } from "@/ui/ChartCard";
import { FilterSelect } from "@/ui/FilterSelect";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateDescription,
  PageHeader,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { Link } from "@/ui/Link";
import { List, ListLoadMore, ListRow } from "@/ui/List";
import { StatTile, StatTileGroup } from "@/ui/StatTile";
import { Time } from "@/ui/Time";
import { lowTextColorClassNames, type UIColor } from "@/util/colors";
import { formatCount, formatList } from "@/util/intl";

import { ProjectBranchLink, ProjectCommitLink } from "./ProjectGitLink";
import {
  formatTestDuration,
  getTestCaseContext,
  getTestCaseName,
} from "./TestCases";

// As on the page it is opened from, recharts loads once there is a chart.
const TestDurationChart = lazy(() =>
  import("./TestCaseCharts").then((module) => ({
    default: module.TestDurationChart,
  })),
);
const TestResultsChart = lazy(() =>
  import("./TestCaseCharts").then((module) => ({
    default: module.TestResultsChart,
  })),
);

const _TestCaseFragment = graphql(`
  fragment TestCaseDetails_TestCase on TestCase {
    id
    kind
    file
    titlePath
    variant
    suites
    days {
      date
      passedCount
      failedCount
      flakyCount
      skippedCount
      meanDurationMs
    }
    executions(first: $first, after: $after, outcome: $outcome) {
      pageInfo {
        hasNextPage
      }
      edges {
        id
        createdAt
        outcome
        attempts
        durationMs
        suite
        branch
        commit
        ciProvider
        runId
        runAttempt
      }
    }
  }
`);

const _RepositoryFragment = graphql(`
  fragment TestCaseDetails_Repository on Repository {
    __typename
    id
    url
  }
`);

type TestCase = DocumentType<typeof _TestCaseFragment>;
type Execution = TestCase["executions"]["edges"][number];
type Repository = DocumentType<typeof _RepositoryFragment>;

const OUTCOMES: Record<
  TestCaseOutcome,
  { label: string; color: UIColor; icon: React.ComponentType<IconProps> }
> = {
  [TestCaseOutcome.Passed]: {
    label: "Passed",
    color: "success",
    icon: CheckIcon,
  },
  [TestCaseOutcome.Failed]: { label: "Failed", color: "danger", icon: XIcon },
  [TestCaseOutcome.Flaky]: {
    label: "Flaky",
    color: "warning",
    icon: RefreshCwIcon,
  },
  [TestCaseOutcome.Skipped]: {
    label: "Skipped",
    color: "neutral",
    icon: MinusIcon,
  },
};

type IconProps = { className?: string };

/**
 * The history of a test or of a file. Kept free of data fetching, for its
 * stories to render every state.
 */
export function TestCaseDetails(props: {
  testCase: TestCase;
  repository: Repository | null;
  testInsightsURL: string;
  /** The result runs are filtered on, null for all of them. */
  outcome: TestCaseOutcome | null;
  onOutcomeChange: (outcome: TestCaseOutcome | null) => void;
  /** Whether the runs shown are those of the previous filter. */
  isUpdating: boolean;
  onLoadMore: () => unknown;
}) {
  const {
    testCase,
    repository,
    testInsightsURL,
    outcome,
    onOutcomeChange,
    isUpdating,
    onLoadMore,
  } = props;
  const { executions } = testCase;
  const totals = getTotals(testCase.days);
  return (
    <>
      <Link
        href={testInsightsURL}
        className="mb-3 inline-flex items-center gap-1.5 self-start text-sm"
      >
        <ArrowLeftIcon className="size-3.5" />
        Test insights
      </Link>
      <PageHeader>
        <PageHeaderContent className="min-w-0 wrap-anywhere">
          <Heading>{getTestCaseName(testCase)}</Heading>
          <PageHeaderHeadline>{getHeadline(testCase)}</PageHeaderHeadline>
        </PageHeaderContent>
      </PageHeader>
      <div className="flex flex-col gap-4">
        {totals.runs > 0 ? (
          <>
            <Figures totals={totals} />
            <Charts days={testCase.days} />
          </>
        ) : null}
        <section aria-labelledby="test-runs" className="mt-2">
          <div className="mb-3 flex items-center justify-between gap-4">
            <h2 id="test-runs" className="font-semibold">
              Runs
            </h2>
            <FilterSelect
              aria-label="Result"
              allLabel="All results"
              options={Object.values(TestCaseOutcome).map((value) => ({
                value,
                label: OUTCOMES[value].label,
                icon: <OutcomeIcon outcome={value} />,
              }))}
              value={outcome}
              onChange={onOutcomeChange}
            />
          </div>
          {executions.edges.length > 0 ? (
            <div className={clsx(isUpdating && "animate-pulse")}>
              <List>
                {executions.edges.map((execution) => (
                  <ExecutionRow
                    key={execution.id}
                    execution={execution}
                    repository={repository}
                    namesSuite={testCase.suites.length > 1}
                  />
                ))}
              </List>
              {executions.pageInfo.hasNextPage ? (
                <ListLoadMore onClick={onLoadMore} />
              ) : null}
            </div>
          ) : (
            <Card>
              <EmptyState>
                <Heading>No runs</Heading>
                <EmptyStateDescription>
                  {outcome
                    ? "No run of the last 90 days has this result."
                    : "It hasn't run in the last 90 days."}
                </EmptyStateDescription>
              </EmptyState>
            </Card>
          )}
        </section>
      </div>
    </>
  );
}

function getHeadline(testCase: TestCase) {
  const { suites } = testCase;
  return [
    suites.length > 0
      ? `${formatList(suites)} ${suites.length === 1 ? "suite" : "suites"}`
      : null,
    getTestCaseContext(testCase),
  ]
    .filter(Boolean)
    .join(" · ");
}

function NoChart(props: { children: ReactNode }) {
  return <p className="text-low text-sm">{props.children}</p>;
}

/** What the test did over the days of its history. */
function getTotals(days: TestCase["days"]) {
  const totals = { passed: 0, failed: 0, flaky: 0, durationMs: 0 };
  for (const day of days) {
    totals.passed += day.passedCount;
    totals.failed += day.failedCount;
    totals.flaky += day.flakyCount;
    totals.durationMs += (day.meanDurationMs ?? 0) * day.passedCount;
  }
  return { ...totals, runs: totals.passed + totals.failed + totals.flaky };
}

function Figures(props: { totals: ReturnType<typeof getTotals> }) {
  const { totals } = props;
  const { runs } = totals;
  return (
    <StatTileGroup className="sm:grid-cols-2 lg:grid-cols-4">
      <StatTile
        icon={PlayIcon}
        color="primary"
        label="Runs"
        value={runs}
        hint="In the last 90 days"
      />
      <StatTile
        icon={TimerIcon}
        color="storybook"
        label="Mean duration"
        value={totals.passed > 0 ? totals.durationMs / totals.passed : null}
        format={formatTestDuration}
        hint="When it passes on its first attempt"
      />
      <StatTile
        icon={RefreshCwIcon}
        color="warning"
        label="Flaky rate"
        value={totals.flaky / runs}
        format="percent"
        significantDigits={2}
        hint={`${formatCount(totals.flaky, "run")} passed on a retry`}
      />
      <StatTile
        icon={XIcon}
        color="danger"
        label="Failure rate"
        value={totals.failed / runs}
        format="percent"
        significantDigits={2}
        hint={`${formatCount(totals.failed, "run")} failed`}
      />
    </StatTileGroup>
  );
}

function Charts(props: { days: TestCase["days"] }) {
  const { days } = props;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title="Duration"
        description="Mean per day of the runs that passed on their first attempt."
      >
        {days.some((day) => day.meanDurationMs !== null) ? (
          <Suspense fallback={<div aria-busy />}>
            <TestDurationChart days={days} />
          </Suspense>
        ) : (
          <NoChart>No run passed on its first attempt.</NoChart>
        )}
      </ChartCard>
      <ChartCard
        title="Failed and flaky runs"
        description="Per day. A flaky run passed on a retry."
      >
        {days.some((day) => day.failedCount + day.flakyCount > 0) ? (
          <Suspense fallback={<div aria-busy />}>
            <TestResultsChart days={days} />
          </Suspense>
        ) : (
          <NoChart>No run failed or needed a retry.</NoChart>
        )}
      </ChartCard>
    </div>
  );
}

function OutcomeIcon(props: { outcome: TestCaseOutcome }) {
  const { icon: Icon, color } = OUTCOMES[props.outcome];
  return (
    <Icon className={clsx("size-4 shrink-0", lowTextColorClassNames[color])} />
  );
}

function ExecutionRow(props: {
  execution: Execution;
  repository: Repository | null;
  /** Whether several suites run the test. */
  namesSuite: boolean;
}) {
  const { execution, repository, namesSuite } = props;
  const ciRunURL = getCIRunURL(execution, repository);
  return (
    <ListRow className="flex items-center gap-x-6 gap-y-1.5 px-4 py-3 text-sm max-md:flex-wrap">
      <div className="flex w-24 shrink-0 items-center gap-2 font-medium">
        <OutcomeIcon outcome={execution.outcome} />
        {OUTCOMES[execution.outcome].label}
      </div>
      <div className="w-40 shrink-0 tabular-nums max-md:w-auto max-md:flex-1">
        {execution.outcome === TestCaseOutcome.Skipped
          ? null
          : formatTestDuration(execution.durationMs)}
        {execution.attempts > 1 ? (
          <span className="text-low"> in {execution.attempts} attempts</span>
        ) : null}
      </div>
      {namesSuite ? (
        <div className="w-24 shrink-0 truncate max-md:w-auto">
          {execution.suite}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 gap-4 text-xs max-md:basis-full">
        <ProjectBranchLink
          className="inline-flex min-w-0 items-center"
          repository={repository}
          branch={execution.branch}
        />
        <ProjectCommitLink
          className="inline-flex shrink-0 items-center"
          repository={repository}
          commit={execution.commit}
        />
      </div>
      {ciRunURL ? (
        <Link href={ciRunURL} target="_blank" className="shrink-0 text-xs">
          View CI run
        </Link>
      ) : null}
      <div className="text-low w-28 shrink-0 text-right text-xs max-md:ml-auto max-md:w-auto">
        <Time date={execution.createdAt} />
      </div>
    </ListRow>
  );
}

/** Only GitHub Actions gives its runs a URL made of what reports hold. */
function getCIRunURL(execution: Execution, repository: Repository | null) {
  const { ciProvider, runId, runAttempt } = execution;
  if (
    repository?.__typename !== "GithubRepository" ||
    ciProvider !== "github-actions" ||
    !runId
  ) {
    return null;
  }
  const url = `${repository.url}/actions/runs/${encodeURIComponent(runId)}`;
  return runAttempt ? `${url}/attempts/${runAttempt}` : url;
}
