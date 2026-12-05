import { useApolloClient } from "@apollo/client/react";

import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { TestResolutionActions } from "@/containers/Test/TestResolution";
import { graphql, type DocumentType } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";

import type { ProjectParams } from "../Project/ProjectParams";

const _TestFragment = graphql(`
  fragment TestResolutionControls_Test on Test {
    id
    resolution {
      id
      status
    }
  }
`);

type Test = DocumentType<typeof _TestFragment>;

const ResolveTestMutation = graphql(`
  mutation TestPage_resolveTest(
    $input: ResolveTestInput!
    $accountSlug: String!
    $projectName: String!
  ) {
    resolveTest(input: $input) {
      id
      # Resolving follows the test.
      subscribed
      resolution {
        id
        status
      }
      trails {
        ...TestResolution_AuditTrail
      }
    }
  }
`);

const UnresolveTestMutation = graphql(`
  mutation TestPage_unresolveTest(
    $input: UnresolveTestInput!
    $accountSlug: String!
    $projectName: String!
  ) {
    unresolveTest(input: $input) {
      id
      resolution {
        id
        status
      }
      trails {
        ...TestResolution_AuditTrail
      }
    }
  }
`);

/**
 * Resolve or unresolve the test, for the users who can review the project.
 */
export function TestResolutionControls(props: {
  test: Test;
  params: ProjectParams;
}) {
  const { test, params } = props;
  const client = useApolloClient();
  const canReview = useProjectPermission(ProjectPermission.Review);
  if (!canReview) {
    return null;
  }
  const variables = {
    accountSlug: params.accountSlug,
    projectName: params.projectName,
  };
  return (
    <TestResolutionActions
      status={test.resolution?.status ?? null}
      testId={test.id}
      onResolve={async (commit) => {
        await client.mutate({
          mutation: ResolveTestMutation,
          variables: { ...variables, input: { testId: test.id, commit } },
        });
      }}
      onUnresolve={async () => {
        await client.mutate({
          mutation: UnresolveTestMutation,
          variables: { ...variables, input: { testId: test.id } },
        });
      }}
    />
  );
}
