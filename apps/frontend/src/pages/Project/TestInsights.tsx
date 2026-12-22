import { Suspense, useDeferredValue } from "react";
import {
  useBackgroundQuery,
  useReadQuery,
  useSuspenseQuery,
  type QueryRef,
} from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import {
  parseAsString,
  parseAsStringLiteral,
  useQueryState,
  useQueryStates,
} from "nuqs";

import { graphql, type DocumentType } from "@/gql";
import { Page, PageContainer } from "@/ui/Layout";

import { NotFound } from "../NotFound";
import { useProjectParams, type ProjectParams } from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";
import { TestInsightsDashboard } from "./TestInsightsDashboard";
import {
  RANKING_NAMES,
  TestInsightsRankings,
  TestInsightsRankingsFallback,
} from "./TestInsightsRankings";

const ProjectQuery = graphql(`
  query ProjectTestInsights_project(
    $accountSlug: String!
    $projectName: String!
    $timeZone: String!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      testInsights(timeZone: $timeZone) {
        name
        framework
        runCount
        testCount
        flakyTestCount
        medianDurationMs
        balanced
        balancedSince
        balancedRuns {
          count
          durationMs
          durationWithoutBalancingMs
          shards {
            balancedMs
            unbalancedMs
          }
        }
        unbalancedRuns {
          count
          durationMs
          durationWithBalancingMs
          shards {
            balancedMs
            unbalancedMs
          }
        }
        runsBeforeBalancing {
          count
          durationMs
        }
        savedThisMonthMs
        potentialSavingMs
        days {
          date
          runCount
          durationMs
          durationWithoutBalancingMs
          durationWithBalancingMs
        }
        shardedRuns {
          id
          createdAt
          branch
          commit
          balanced
          fastestShardMs
          slowestShardMs
          durationWithoutBalancingMs
        }
      }
    }
  }
`);

/**
 * Apart from the rest of the page, which doesn't wait for it: it reads the
 * stats of every test, which takes a second on the largest projects.
 */
const RankingsQuery = graphql(`
  query ProjectTestInsights_rankings(
    $accountSlug: String!
    $projectName: String!
    $suite: String
    $variant: String
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      testCaseVariants(suite: $suite)
      testCaseRankings(suite: $suite, variant: $variant) {
        slowestFiles {
          ...TestInsightsRankings_TestCaseRanking
        }
        slowestTests {
          ...TestInsightsRankings_TestCaseRanking
        }
        flakyTests {
          ...TestInsightsRankings_TestCaseRanking
        }
        failingTests {
          ...TestInsightsRankings_TestCaseRanking
        }
      }
    }
  }
`);

type RankingsQueryRef = QueryRef<DocumentType<typeof RankingsQuery>>;

const filtersSchema = { suite: parseAsString, variant: parseAsString };

function Rankings(props: { queryRef: RankingsQueryRef; isUpdating: boolean }) {
  const [{ variant }, setFilters] = useQueryStates(filtersSchema);
  // Apart from the filters, for the rest of the page not to render with it.
  const [ranking, setRanking] = useQueryState(
    "ranking",
    parseAsStringLiteral(RANKING_NAMES).withDefault("slowestFiles"),
  );
  const {
    data: { project },
  } = useReadQuery(props.queryRef);
  invariant(project, "The page renders rankings once it has the project");
  return (
    <TestInsightsRankings
      rankings={project.testCaseRankings}
      selectedRanking={ranking}
      onSelectedRankingChange={setRanking}
      variants={project.testCaseVariants}
      selectedVariant={variant}
      onSelectedVariantChange={(variant) => void setFilters({ variant })}
      isUpdating={props.isUpdating}
    />
  );
}

function PageContent(props: { params: ProjectParams }) {
  const { params } = props;
  const [filters, setFilters] = useQueryStates(filtersSchema);
  const deferredFilters = useDeferredValue(filters);
  // Started here, not to wait for the query below.
  const [rankingsQueryRef] = useBackgroundQuery(RankingsQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      ...deferredFilters,
    },
  });
  const {
    data: { project },
  } = useSuspenseQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  if (!project) {
    return <NotFound />;
  }
  return (
    <TestInsightsDashboard
      suites={project.testInsights}
      selectedSuite={filters.suite}
      // Another suite has variants of its own.
      onSelectedSuiteChange={(suite) =>
        void setFilters({ suite, variant: null })
      }
      rankings={
        <Suspense fallback={<TestInsightsRankingsFallback />}>
          <Rankings
            queryRef={rankingsQueryRef}
            isUpdating={filters !== deferredFilters}
          />
        </Suspense>
      }
    />
  );
}

export function Component() {
  const params = useProjectParams();
  invariant(params, "it is a project route");
  return (
    <Page>
      <ProjectTitle params={params}>Test insights</ProjectTitle>
      <PageContainer>
        <PageContent params={params} />
      </PageContainer>
    </Page>
  );
}
