import { useState, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CircleCheckIcon,
  TimerIcon,
} from "lucide-react";
import { useResolvedPath } from "react-router";

import { graphql, type DocumentType } from "@/gql";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { FilterSelect } from "@/ui/FilterSelect";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIcon,
} from "@/ui/Layout";
import { List, ListHeaderRow, ListRowLink } from "@/ui/List";
import { Loader } from "@/ui/Loader";
import { PillTab, TabList, TabPanel, Tabs } from "@/ui/Tab";
import { Tooltip } from "@/ui/Tooltip";
import { Truncable } from "@/ui/Truncable";

import {
  formatRate,
  formatStatsDay,
  formatTestDuration,
  getTestCaseContext,
  getTestCaseName,
} from "./TestCases";

const _RankingFragment = graphql(`
  fragment TestInsightsRankings_TestCaseRanking on TestCaseRanking {
    totalCount
    items {
      testCase {
        id
        kind
        file
        titlePath
        variant
      }
      runCount
      failedCount
      flakyCount
      meanDurationMs
      durationChange
      lastFailedOn
      lastFlakyOn
    }
  }
`);

type Ranking = DocumentType<typeof _RankingFragment>;
type RankedTestCase = Ranking["items"][number];

export const RANKING_NAMES = [
  "slowest-files",
  "slowest-tests",
  "flaky",
  "failing",
] as const;

export type RankingName = (typeof RANKING_NAMES)[number];

/** The tests shown before asking for more. */
const PREVIEW_COUNT = 10;

/** Below this, a change of duration is more likely noise than a trend. */
const MIN_DURATION_CHANGE = 0.05;

type Column = {
  label: string;
  tooltip?: string;
  className: string;
  render: (item: RankedTestCase) => ReactNode;
};

/** A phone has room for the test and the figure it is ranked on. */
const SECONDARY_CLASS_NAME = "max-md:hidden";

const durationColumns: Column[] = [
  {
    label: "Mean duration",
    tooltip: "Runs that passed on their first attempt",
    className: "w-28",
    render: ({ meanDurationMs }) =>
      meanDurationMs === null ? "-" : formatTestDuration(meanDurationMs),
  },
  {
    label: "Trend",
    tooltip: "Mean duration of the last 7 days, compared with the 23 before",
    className: clsx("w-20", SECONDARY_CLASS_NAME),
    render: ({ durationChange }) => <DurationChange change={durationChange} />,
  },
  {
    label: "Runs",
    className: clsx("w-20", SECONDARY_CLASS_NAME),
    render: ({ runCount }) => runCount.toLocaleString(),
  },
];

const RANKINGS: Record<
  RankingName,
  {
    label: string;
    /** Whether the number of tests is worth a look before opening the tab. */
    showsCount: boolean;
    /** What a row is, when counted. */
    noun: string;
    columns: Column[];
    empty: { title: string; description: string };
  }
> = {
  "slowest-files": {
    label: "Slowest files",
    showsCount: false,
    noun: "File",
    columns: durationColumns,
    empty: {
      title: "No durations yet",
      description:
        "Files are ranked once their tests pass on their first attempt.",
    },
  },
  "slowest-tests": {
    label: "Slowest tests",
    showsCount: false,
    noun: "Test",
    columns: durationColumns,
    empty: {
      title: "No durations yet",
      description: "Tests are ranked once they pass on their first attempt.",
    },
  },
  flaky: {
    label: "Flaky tests",
    showsCount: true,
    noun: "Test",
    columns: [
      {
        label: "Flaky runs",
        tooltip: "Runs that passed on a retry",
        className: "w-28",
        render: ({ flakyCount, runCount }) => (
          <CountOfRuns count={flakyCount} runCount={runCount} />
        ),
      },
      {
        label: "Flaky rate",
        className: clsx("w-20", SECONDARY_CLASS_NAME),
        render: ({ flakyCount, runCount }) => formatRate(flakyCount, runCount),
      },
      {
        label: "Last flaky",
        className: clsx("w-20", SECONDARY_CLASS_NAME),
        render: ({ lastFlakyOn }) =>
          lastFlakyOn ? formatStatsDay(lastFlakyOn) : "-",
      },
    ],
    empty: {
      title: "No flaky tests",
      description: "No test passed on a retry in the last 30 days.",
    },
  },
  failing: {
    label: "Failing tests",
    showsCount: true,
    noun: "Test",
    columns: [
      {
        label: "Failed runs",
        tooltip: "Runs that failed on every attempt",
        className: "w-28",
        render: ({ failedCount, runCount }) => (
          <CountOfRuns count={failedCount} runCount={runCount} />
        ),
      },
      {
        label: "Failure rate",
        className: clsx("w-20", SECONDARY_CLASS_NAME),
        render: ({ failedCount, runCount }) =>
          formatRate(failedCount, runCount),
      },
      {
        label: "Last failed",
        className: clsx("w-20", SECONDARY_CLASS_NAME),
        render: ({ lastFailedOn }) =>
          lastFailedOn ? formatStatsDay(lastFailedOn) : "-",
      },
    ],
    empty: {
      title: "No failing tests",
      description: "No test failed in the last 30 days.",
    },
  },
};

/**
 * The slowest, flaky and failing tests. Kept free of data fetching, for its
 * stories to render every state.
 */
export function TestInsightsRankings(props: {
  rankings: Record<RankingName, Ranking>;
  selectedRanking: RankingName;
  onSelectedRankingChange: (ranking: RankingName) => void;
  /** The variants to filter on, such as the projects of Playwright. */
  variants: string[];
  selectedVariant: string | null;
  onSelectedVariantChange: (variant: string | null) => void;
  /** Whether the rankings shown are those of the previous filters. */
  isUpdating: boolean;
}) {
  const {
    rankings,
    selectedRanking,
    onSelectedRankingChange,
    variants,
    selectedVariant,
    onSelectedVariantChange,
    isUpdating,
  } = props;
  return (
    <RankingsSection>
      <Tabs
        value={selectedRanking}
        onValueChange={(value) => {
          const ranking = RANKING_NAMES.find((name) => name === value);
          if (ranking) {
            onSelectedRankingChange(ranking);
          }
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div>
            <TabList className="flex flex-wrap gap-2" aria-label="Rankings">
              {RANKING_NAMES.map((name) => (
                <PillTab key={name} value={name}>
                  {RANKINGS[name].label}
                  {RANKINGS[name].showsCount ? (
                    <span className="text-low ml-1.5 tabular-nums">
                      {rankings[name].totalCount.toLocaleString()}
                    </span>
                  ) : null}
                </PillTab>
              ))}
            </TabList>
          </div>
          {variants.length > 1 || selectedVariant !== null ? (
            <FilterSelect
              aria-label="Variant"
              allLabel="All variants"
              options={getVariantOptions(variants, selectedVariant)}
              value={selectedVariant}
              onChange={onSelectedVariantChange}
            />
          ) : null}
        </div>
        {RANKING_NAMES.map((name) => (
          <TabPanel
            key={name}
            value={name}
            className={clsx(
              "focus:outline-hidden",
              isUpdating && "animate-pulse",
            )}
          >
            {rankings[name].items.length > 0 ? (
              <RankingTable name={name} ranking={rankings[name]} />
            ) : (
              <EmptyRanking
                name={name}
                onVariantReset={
                  selectedVariant === null
                    ? null
                    : () => onSelectedVariantChange(null)
                }
              />
            )}
          </TabPanel>
        ))}
      </Tabs>
    </RankingsSection>
  );
}

/** Holds the space of a first page of tests. */
export function TestInsightsRankingsFallback() {
  return (
    <RankingsSection>
      <Card className="flex min-h-160 items-center justify-center">
        <Loader className="text-low size-8" />
      </Card>
    </RankingsSection>
  );
}

function RankingsSection(props: { children: ReactNode }) {
  return (
    <section aria-labelledby="test-rankings" className="mt-6">
      <h2 id="test-rankings" className="font-semibold">
        Tests
      </h2>
      <p className="text-low mb-3 text-sm">
        Ranked over the last 30 days. Open one to see its history.
      </p>
      {props.children}
    </section>
  );
}

/** A variant that stopped running stays listed while it is filtered on. */
function getVariantOptions(variants: string[], selected: string | null) {
  const listed =
    selected === null || variants.includes(selected)
      ? variants
      : [...variants, selected];
  return listed.map((variant) => ({ value: variant, label: variant }));
}

function RankingTable(props: { name: RankingName; ranking: Ranking }) {
  const { name, ranking } = props;
  const { noun, columns } = RANKINGS[name];
  const [isExpanded, setIsExpanded] = useState(false);
  const items = isExpanded
    ? ranking.items
    : ranking.items.slice(0, PREVIEW_COUNT);
  return (
    <>
      <List>
        <ListHeaderRow role="row">
          <div role="columnheader" className="min-w-0 flex-1">
            {noun}
          </div>
          {columns.map((column) => (
            <div
              key={column.label}
              role="columnheader"
              className={clsx("shrink-0 text-right", column.className)}
            >
              {column.tooltip ? (
                <Tooltip content={column.tooltip}>
                  <span className="underline-emphasis">{column.label}</span>
                </Tooltip>
              ) : (
                column.label
              )}
            </div>
          ))}
        </ListHeaderRow>
        {items.map((item) => (
          <TestCaseRow key={item.testCase.id} item={item} columns={columns} />
        ))}
      </List>
      {items.length < ranking.items.length ? (
        <Button
          variant="secondary"
          className="mt-2 w-full justify-center"
          onClick={() => setIsExpanded(true)}
        >
          Show more
        </Button>
      ) : ranking.totalCount > items.length ? (
        <p className="text-low mt-3 text-center text-xs">
          Top {items.length} of {ranking.totalCount.toLocaleString()}{" "}
          {noun.toLowerCase()}s
        </p>
      ) : null}
    </>
  );
}

function TestCaseRow(props: { item: RankedTestCase; columns: Column[] }) {
  const { item, columns } = props;
  const path = useResolvedPath(item.testCase.id);
  const context = getTestCaseContext(item.testCase);
  return (
    <ListRowLink
      href={path.pathname}
      className="flex items-center gap-6 px-4 py-3 text-sm"
    >
      <div className="min-w-0 flex-1">
        <Truncable className="font-medium">
          {getTestCaseName(item.testCase)}
        </Truncable>
        {context ? (
          <Truncable className="text-low text-xs">{context}</Truncable>
        ) : null}
      </div>
      {columns.map((column) => (
        <div
          key={column.label}
          className={clsx("shrink-0 text-right tabular-nums", column.className)}
        >
          {column.render(item)}
        </div>
      ))}
    </ListRowLink>
  );
}

function CountOfRuns(props: { count: number; runCount: number }) {
  return (
    <>
      {props.count.toLocaleString()}{" "}
      <span className="text-low">of {props.runCount.toLocaleString()}</span>
    </>
  );
}

function DurationChange(props: { change: number | null }) {
  const { change } = props;
  if (change === null) {
    return <span className="text-low">-</span>;
  }
  const value = Math.abs(change).toLocaleString(undefined, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  if (Math.abs(change) < MIN_DURATION_CHANGE) {
    return <span className="text-low">Stable</span>;
  }
  const isSlower = change > 0;
  const Icon = isSlower ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1",
        isSlower ? "text-danger-low" : "text-success-low",
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="sr-only">{isSlower ? "Slower by" : "Faster by"}</span>
      {value}
    </span>
  );
}

function EmptyRanking(props: {
  name: RankingName;
  /** Null without a filter on a variant. */
  onVariantReset: (() => void) | null;
}) {
  const { name, onVariantReset } = props;
  const { empty, showsCount } = RANKINGS[name];
  return (
    <Card>
      <EmptyState>
        <EmptyStateIcon>
          {/* An empty list of flaky or failing tests is good news. */}
          {showsCount ? (
            <CircleCheckIcon strokeWidth={1} />
          ) : (
            <TimerIcon strokeWidth={1} />
          )}
        </EmptyStateIcon>
        <Heading>{empty.title}</Heading>
        <EmptyStateDescription>{empty.description}</EmptyStateDescription>
        {onVariantReset ? (
          <EmptyStateActions>
            <Button variant="secondary" onClick={onVariantReset}>
              Show all variants
            </Button>
          </EmptyStateActions>
        ) : null}
      </EmptyState>
    </Card>
  );
}
