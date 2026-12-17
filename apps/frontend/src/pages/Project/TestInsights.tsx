import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { parseAsString, useQueryState } from "nuqs";

import { graphql } from "@/gql";
import { Page, PageContainer } from "@/ui/Layout";

import { NotFound } from "../NotFound";
import { useProjectParams, type ProjectParams } from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";
import { TestInsightsDashboard } from "./TestInsightsDashboard";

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

function PageContent(props: { params: ProjectParams }) {
  const { params } = props;
  const [suite, setSuite] = useQueryState("suite", parseAsString);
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
      onSelectedSuiteChange={setSuite}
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
