import { useDeferredValue } from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { parseAsStringEnum, useQueryState } from "nuqs";
import { useParams } from "react-router";

import { graphql } from "@/gql";
import { TestCaseOutcome } from "@/gql/graphql";
import { Page, PageContainer } from "@/ui/Layout";

import { NotFound } from "../NotFound";
import {
  getProjectURL,
  useProjectParams,
  type ProjectParams,
} from "./ProjectParams";
import { ProjectTitle } from "./ProjectTitle";
import { TestCaseDetails } from "./TestCaseDetails";
import { getTestCaseName } from "./TestCases";

const PAGE_SIZE = 30;

const TestCaseQuery = graphql(`
  query ProjectTestCase_project(
    $accountSlug: String!
    $projectName: String!
    $testCaseId: ID!
    $first: Int!
    $after: Int!
    $outcome: TestCaseOutcome
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      repository {
        id
        ...TestCaseDetails_Repository
      }
      testCase(id: $testCaseId) {
        id
        ...TestCaseDetails_TestCase
      }
    }
  }
`);

function PageContent(props: { params: ProjectParams; testCaseId: string }) {
  const { params, testCaseId } = props;
  const [outcome, setOutcome] = useQueryState(
    "result",
    parseAsStringEnum(Object.values(TestCaseOutcome)),
  );
  const deferredOutcome = useDeferredValue(outcome);
  const {
    data: { project },
    fetchMore,
  } = useSuspenseQuery(TestCaseQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      testCaseId,
      outcome: deferredOutcome,
      first: PAGE_SIZE,
      after: 0,
    },
  });
  const testCase = project?.testCase;
  if (!testCase) {
    return (
      <>
        <ProjectTitle params={params}>Test not found</ProjectTitle>
        <NotFound />
      </>
    );
  }
  return (
    <>
      <ProjectTitle params={params}>{getTestCaseName(testCase)}</ProjectTitle>
      <TestCaseDetails
        testCase={testCase}
        repository={project.repository ?? null}
        testInsightsURL={`${getProjectURL(params)}/test-insights`}
        outcome={outcome}
        onOutcomeChange={(outcome) => void setOutcome(outcome)}
        isUpdating={outcome !== deferredOutcome}
        onLoadMore={() =>
          fetchMore({
            variables: { after: testCase.executions.edges.length },
            updateQuery: (prev, { fetchMoreResult }) => {
              const previous = prev.project?.testCase;
              const next = fetchMoreResult.project?.testCase;
              if (!prev.project || !previous || !next) {
                return prev;
              }
              return {
                ...prev,
                project: {
                  ...prev.project,
                  testCase: {
                    ...previous,
                    executions: {
                      ...next.executions,
                      edges: [
                        ...previous.executions.edges,
                        ...next.executions.edges,
                      ],
                    },
                  },
                },
              };
            },
          })
        }
      />
    </>
  );
}

export function Component() {
  const params = useProjectParams();
  invariant(params, "it is a project route");
  const { testCaseId } = useParams();
  invariant(testCaseId, "it is a test route");
  return (
    <Page>
      <PageContainer>
        <PageContent params={params} testCaseId={testCaseId} />
      </PageContainer>
    </Page>
  );
}
