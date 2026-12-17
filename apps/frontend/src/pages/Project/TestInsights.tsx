import { Suspense, useDeferredValue, useMemo } from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";

import { graphql } from "@/gql";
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
        }
        runsBeforeBalancing {
          count
          durationMs
        }
        savedThisMonthMs
        potentialSavingMs
        potentialSavingRunCount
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

const filtersSchema = {
  suite: parseAsString,
  variant: parseAsString,
  ranking: parseAsStringLiteral(RANKING_NAMES).withDefault("slowest-files"),
};

function Rankings(props: { params: ProjectParams }) {
  const { accountSlug, projectName } = props.params;
  const [{ suite, variant, ranking }, setFilters] =
    useQueryStates(filtersSchema);
  const filters = useMemo(() => ({ suite, variant }), [suite, variant]);
  const deferredFilters = useDeferredValue(filters);
  const {
    data: { project },
  } = useSuspenseQuery(RankingsQuery, {
    variables: { accountSlug, projectName, ...deferredFilters },
  });
  invariant(project, "The page renders rankings once it has the project");
  const { testCaseRankings } = project;
  return (
    <TestInsightsRankings
      rankings={{
        "slowest-files": testCaseRankings.slowestFiles,
        "slowest-tests": testCaseRankings.slowestTests,
        flaky: testCaseRankings.flakyTests,
        failing: testCaseRankings.failingTests,
      }}
      selectedRanking={ranking}
      onSelectedRankingChange={(ranking) => void setFilters({ ranking })}
      variants={project.testCaseVariants}
      selectedVariant={variant}
      onSelectedVariantChange={(variant) => void setFilters({ variant })}
      isUpdating={filters !== deferredFilters}
    />
  );
}

function PageContent(props: { params: ProjectParams }) {
  const { params } = props;
  const [{ suite }, setFilters] = useQueryStates(filtersSchema);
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
      selectedSuite={suite}
      // Another suite has variants of its own.
      onSelectedSuiteChange={(suite) =>
        void setFilters({ suite, variant: null })
      }
      rankings={
        <Suspense fallback={<TestInsightsRankingsFallback />}>
          <Rankings params={params} />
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
