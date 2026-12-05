import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useTransition,
} from "react";
import {
  useBackgroundQuery,
  useReadQuery,
  useSuspenseQuery,
  type QueryRef,
} from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import {
  ActivityIcon,
  CameraIcon,
  FileImageIcon,
  GitCompareArrowsIcon,
  SearchIcon,
} from "lucide-react";
import { parseAsString, useQueryStates } from "nuqs";
import { useResolvedPath } from "react-router";

import {
  constraintSize,
  DiffCard,
  SingleImage,
} from "@/containers/Build/BuildDiffListPrimitives";
import { TestsIllustration } from "@/containers/EmptyStateIllustrations";
import { PeriodSelect } from "@/containers/PeriodSelect";
import { FlakinessCircleIndicator } from "@/containers/Test/FlakinessCircleIndicator";
import { useTestPeriodState } from "@/containers/Test/Period";
import { SeenChange } from "@/containers/Test/SeenChange";
import { TestResolutionChip } from "@/containers/Test/TestResolution";
import { graphql, type DocumentType } from "@/gql";
import { Button } from "@/ui/Button";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateIcon,
  EmptyStateIllustration,
  EmptyStateLearnMore,
  EmptyStateStep,
  EmptyStateSteps,
  Page,
  PageContainer,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { List, ListHeaderRow, ListRowLink, ListRowLoader } from "@/ui/List";
import { TextInput, TextInputGroup, TextInputIcon } from "@/ui/TextInput";
import { Tooltip } from "@/ui/Tooltip";
import { Truncable } from "@/ui/Truncable";
import { useEventCallback } from "@/ui/useEventCallback";
import { compactNumberFormatter } from "@/util/intl";
import { checkAreDefaultValues } from "@/util/search-params";

import { NotFound } from "../NotFound";
import {
  ChangesTooltip,
  ConsistencyTooltip,
  FlakinessTooltip,
  StabilityTooltip,
} from "../Test/Widgets";
import { BuildNameFilter, BuildNameFilterParser } from "./BuildNameFilter";
import { useProjectParams, type ProjectParams } from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";

const ProjectTestsQuery = graphql(`
  query ProjectTests_project_tests(
    $accountSlug: String!
    $projectName: String!
    $after: Int!
    $first: Int!
    $filters: TestsFilterInput
    $period: MetricsPeriod!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      tests(first: $first, after: $after, period: $period, filters: $filters) {
        pageInfo {
          totalCount
          hasNextPage
        }
        edges {
          id
          name
          buildName
          status
          resolution {
            id
            status
          }
          screenshot {
            id
            width
            height
            contentType
            url
          }
          lastSeenDiff {
            id
            ...ScreenChange_ScreenshotDiff
          }
          metrics(period: $period) {
            all {
              total
              flakiness
              stability
              changes
              consistency
            }
          }
        }
      }
    }
  }
`);

type ProjectTestsDocument = DocumentType<typeof ProjectTestsQuery>;
type Tests = NonNullable<ProjectTestsDocument["project"]>["tests"];
type Test = Tests["edges"][0];

const ProjectQuery = graphql(`
  query ProjectTests_project($accountSlug: String!, $projectName: String!) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      buildNames
    }
  }
`);

const filtersSchema = {
  name: BuildNameFilterParser,
  search: parseAsString,
};

function PageContent(props: {
  projectQueryRef: QueryRef<DocumentType<typeof ProjectQuery>>;
  params: ProjectParams;
}) {
  const { projectQueryRef, params } = props;
  const periodState = useTestPeriodState();
  const [filters, setFilters] = useQueryStates(filtersSchema);
  const hasFilters = !checkAreDefaultValues(filtersSchema, filters);
  const deferredFilters = useDeferredValue(filters);
  const deferredPeriod = useDeferredValue(periodState.value);
  const isUpdating =
    filters !== deferredFilters || periodState.value !== deferredPeriod;
  const filtersVariable = useMemo(() => {
    return {
      buildName: deferredFilters.name,
      search: deferredFilters.search || undefined,
    };
  }, [deferredFilters]);
  const { fetchMore, data: projectTestData } = useSuspenseQuery(
    ProjectTestsQuery,
    {
      variables: {
        accountSlug: params.accountSlug,
        projectName: params.projectName,
        filters: filtersVariable,
        period: deferredPeriod,
        after: 0,
        first: 20,
      },
    },
  );
  const {
    data: { project },
  } = useReadQuery(projectQueryRef);
  const tests = projectTestData.project?.tests;
  const [isFetchingMore, startFetchMoreTransition] = useTransition();
  const fetchNextPage = useEventCallback(() => {
    invariant(tests);
    startFetchMoreTransition(() => {
      fetchMore({
        variables: {
          after: tests.edges.length,
        },
        updateQuery: (prev, { fetchMoreResult }) => {
          if (!prev.project?.tests?.edges || !fetchMoreResult?.project?.tests) {
            return fetchMoreResult;
          }

          return {
            ...prev,
            project: {
              ...prev.project,
              tests: {
                ...prev.project.tests,
                ...fetchMoreResult.project.tests,
                edges: [
                  ...prev.project.tests.edges,
                  ...fetchMoreResult.project.tests.edges,
                ],
              },
            },
          };
        },
      });
    });
  });

  if (!tests || !project) {
    return <NotFound />;
  }

  if (tests.pageInfo.totalCount === 0 && !hasFilters) {
    return (
      <PageContainer>
        <EmptyState>
          <EmptyStateIllustration>
            <TestsIllustration />
          </EmptyStateIllustration>
          <Heading>No tests yet</Heading>
          <EmptyStateDescription>
            A test is one screenshot name, followed across builds. Once your
            suite uploads its first build, every screenshot shows up here with
            the metrics that tell you which ones you can trust.
          </EmptyStateDescription>
          <EmptyStateLearnMore href="https://argos-ci.com/docs/learn/reliability-and-flakiness/tests-dashboard" />
          <EmptyStateSteps>
            <EmptyStateStep
              icon={<CameraIcon />}
              step="In your suite"
              title="Take a screenshot"
            >
              Call Argos from Playwright, Cypress, Storybook or the CLI. The
              name you give each screenshot becomes the test.
            </EmptyStateStep>
            <EmptyStateStep
              icon={<GitCompareArrowsIcon />}
              step="On every build"
              title="Argos compares it"
            >
              Each run is diffed against the baseline, so a test accumulates a
              history of when it changed and when it stayed put.
            </EmptyStateStep>
            <EmptyStateStep
              icon={<ActivityIcon />}
              step="Back here"
              title="Spot the flaky ones"
            >
              Flakiness, stability and consistency are scored per test, so the
              noisiest ones sort to the top.
            </EmptyStateStep>
          </EmptyStateSteps>
        </EmptyState>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader>
        <PageHeaderContent>
          <Heading>Tests</Heading>
          <PageHeaderHeadline>
            View all the tests associated with this project sorted by flakiness
            score.
          </PageHeaderHeadline>
        </PageHeaderContent>
        <PageHeaderActions>
          <PeriodSelect state={periodState} />
          {project.buildNames.length > 1 && (
            <BuildNameFilter
              buildNames={project.buildNames}
              value={filters.name}
              onChange={(name) => setFilters({ name })}
            />
          )}
          <TextInputGroup className="w-64 max-md:w-full">
            <TextInputIcon>
              <SearchIcon />
            </TextInputIcon>
            <TextInput
              type="search"
              placeholder="Search tests…"
              scale="sm"
              value={filters.search ?? ""}
              onChange={(event) =>
                setFilters({ search: event.target.value || null })
              }
            />
          </TextInputGroup>
        </PageHeaderActions>
      </PageHeader>
      {/* On a phone the table keeps a minimum size. Its width: it scrolls
          sideways inside this box rather than squeezing its columns until the
          test name disappears (the box, not the table, holds the screen width:
          a minimum on it would scroll the whole page). And three quarters of
          the visible height, the header above taking half the screen: the page
          scrolls to it. */}
      <div className="relative flex-1 max-md:min-h-[75dvh] max-md:overflow-x-auto">
        {hasFilters && tests.pageInfo.totalCount === 0 ? (
          <EmptyState>
            <EmptyStateIcon>
              <FileImageIcon strokeWidth={1} />
            </EmptyStateIcon>
            <Heading>No tests</Heading>
            <EmptyStateDescription>
              There is no tests matching the filters.
            </EmptyStateDescription>
            <EmptyStateActions>
              <Button onClick={() => setFilters(null)}>Reset filters</Button>
            </EmptyStateActions>
          </EmptyState>
        ) : (
          <TestsList
            tests={tests}
            fetchNextPage={fetchNextPage}
            isFetchingMore={isFetchingMore}
            isUpdating={isUpdating}
          />
        )}
      </div>
    </PageContainer>
  );
}

function TestsList(props: {
  tests: Tests;
  isFetchingMore: boolean;
  isUpdating: boolean;
  fetchNextPage: () => void;
}) {
  const { tests, isFetchingMore, isUpdating, fetchNextPage } = props;
  const parentRef = useRef<HTMLDivElement>(null);
  const { hasNextPage } = tests.pageInfo;
  const displayCount = tests.edges.length;
  const rowVirtualizer = useVirtualizer({
    count: hasNextPage ? displayCount + 1 : displayCount,
    estimateSize: () => 75,
    getScrollElement: () => parentRef.current,
    overscan: 20,
    getItemKey: (index) => {
      const test = tests.edges[index];
      if (test) {
        return test.id;
      }
      return "loader";
    },
  });

  const virtualItems = rowVirtualizer.getVirtualItems();

  const lastItem = virtualItems[virtualItems.length - 1];
  useEffect(() => {
    if (
      lastItem &&
      lastItem.index === displayCount &&
      !isFetchingMore &&
      hasNextPage &&
      // While the filters are mid-change the rendered list still belongs to the
      // previous ones, so `edges.length` is the wrong offset: paging here would
      // append the old query's second page to the new query's first.
      !isUpdating
    ) {
      fetchNextPage();
    }
  }, [
    lastItem,
    displayCount,
    isFetchingMore,
    hasNextPage,
    isUpdating,
    fetchNextPage,
  ]);

  return (
    <List
      className={clsx(
        "absolute max-h-full w-full overflow-hidden max-md:min-w-280",
        isUpdating && "animate-pulse",
      )}
    >
      <ListHeaderRow>
        <div className="flex-1 truncate">Test</div>
        <div className="w-30 text-right">Last change</div>
        <div className="w-20 text-center">
          <Tooltip content={<FlakinessTooltip />}>
            <span className="underline-emphasis">Flakiness</span>
          </Tooltip>
        </div>
        <div className="w-20 text-right">
          <Tooltip content={<TestsChangesTooltip />}>
            <span className="underline-emphasis">Changes</span>
          </Tooltip>
        </div>
        <div className="w-20 text-right">
          <Tooltip content={<StabilityTooltip />}>
            <span className="underline-emphasis">Stability</span>
          </Tooltip>
        </div>
        <div className="w-20 text-right">
          <Tooltip content={<ConsistencyTooltip />}>
            <span className="underline-emphasis">Consistency</span>
          </Tooltip>
        </div>
      </ListHeaderRow>
      <div ref={parentRef} className="overflow-auto">
        <div
          className="relative"
          style={{
            height: rowVirtualizer.getTotalSize(),
          }}
        >
          {virtualItems.map((virtualRow) => {
            const test = tests.edges[virtualRow.index];

            if (!test) {
              return (
                <ListRowLoader
                  key={virtualRow.key}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  Fetching tests...
                </ListRowLoader>
              );
            }
            return (
              <TestRow
                key={virtualRow.key}
                test={test}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: virtualRow.size,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              />
            );
          })}
        </div>
      </div>
    </List>
  );
}

function TestsChangesTooltip() {
  const periodState = useTestPeriodState();
  return (
    <ChangesTooltip
      periodLabel={periodState.definition[periodState.value].label}
    />
  );
}

const DIFF_IMAGE_CONFIG = {
  maxWidth: 112,
  maxHeight: 56,
  defaultHeight: 56,
};

function TestRow(props: { test: Test; style: React.CSSProperties }) {
  const { test, style } = props;
  const params = useProjectParams();
  invariant(params);
  const resolvedTest = useResolvedPath(test.id);
  return (
    <ListRowLink
      href={resolvedTest.pathname}
      className="flex items-center gap-6 p-4 text-sm"
      style={style}
    >
      <div className="flex flex-1 gap-4 truncate">
        {test.screenshot ? (
          <DiffCard
            isActive={false}
            variant="neutral"
            className="w-28 shrink-0"
          >
            <SingleImage
              contentType={test.screenshot.contentType}
              dimensions={
                test.screenshot.width != null && test.screenshot.height != null
                  ? constraintSize(
                      {
                        width: test.screenshot.width,
                        height: test.screenshot.height,
                      },
                      DIFF_IMAGE_CONFIG,
                    )
                  : {
                      height: DIFF_IMAGE_CONFIG.defaultHeight,
                      width: DIFF_IMAGE_CONFIG.maxWidth,
                    }
              }
              url={test.screenshot.url}
            />
          </DiffCard>
        ) : null}
        <div className="flex flex-col justify-center truncate">
          <div className="flex min-w-0 items-center gap-2">
            <Truncable className="font-medium">{test.name}</Truncable>
            {test.resolution ? (
              <span className="shrink-0">
                <TestResolutionChip status={test.resolution.status} />
              </span>
            ) : null}
          </div>
          {test.buildName !== "default" ? (
            <Truncable className="text-low">{test.buildName}</Truncable>
          ) : null}
        </div>
      </div>
      <div className="w-30 text-right">
        <SeenChange params={params} diff={test.lastSeenDiff ?? null} />
      </div>
      <div className="flex w-20 justify-center">
        <FlakinessCircleIndicator
          value={test.metrics.all.flakiness}
          className="size-12"
        />
      </div>
      <div className="w-20 text-right tabular-nums">
        {test.metrics.all.changes}
      </div>
      <div className="w-20 text-right tabular-nums">
        {compactNumberFormatter.format(test.metrics.all.stability * 100)}
        <small className="text-low ml-0.5">%</small>
      </div>
      <div className="w-20 text-right tabular-nums">
        {compactNumberFormatter.format(test.metrics.all.consistency * 100)}
        <small className="text-low ml-0.5">%</small>
      </div>
    </ListRowLink>
  );
}

export function Component() {
  const params = useProjectParams();
  invariant(params, "it is a project route");

  const [projectQueryRef] = useBackgroundQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
    },
  });

  return (
    <Page>
      <ProjectTitle params={params}>Tests</ProjectTitle>
      <PageContent projectQueryRef={projectQueryRef} params={params} />
    </Page>
  );
}
