import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Helmet } from "react-helmet";
import { useNavigate } from "react-router";

import { graphql, type DocumentType } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";

import { NotFound } from "../NotFound";
import { useProjectOutletContext } from "../Project/ProjectOutletContext";
import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import {
  useAutomationTargetsQuery,
  usePrefetchAutomationTargets,
} from "./ActionFields";
import { AutomationEditor } from "./editor/AutomationEditor";
import { createEmptyGraph } from "./editor/graph";
import { useTestAction } from "./editor/NodePanel";

const ProjectQuery = graphql(`
  query ProjectNewAutomation_project(
    $accountSlug: String!
    $projectName: String!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      buildNames
      account {
        __typename
        id
      }
    }
  }
`);

type ProjectDocument = NonNullable<
  DocumentType<typeof ProjectQuery>["project"]
>;

const CreateAutomationMutation = graphql(`
  mutation NewAutomation_createAutomation(
    $projectId: String!
    $name: String!
    $graph: JSONObject!
  ) {
    createAutomationRule(
      input: { projectId: $projectId, name: $name, graph: $graph }
    ) {
      id
      createdAt
      name
      on
    }
  }
`);

function NewAutomationPage() {
  const params = useProjectParams();
  invariant(params, "Project params are required");

  usePrefetchAutomationTargets();
  const {
    data: { project },
  } = useSuspenseQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
    },
  });

  if (!project || project.account?.__typename !== "Team") {
    return <NotFound />;
  }

  return (
    <Page>
      <Helmet>
        <title>
          New Automation Rule • {params.accountSlug}/{params.projectName}
        </title>
      </Helmet>
      <PageContainer>
        <PageHeader>
          <PageHeaderContent>
            <Heading>New Automation Rule</Heading>
            <PageHeaderHeadline>
              Choose what triggers the rule, then add the steps it runs.
            </PageHeaderHeadline>
          </PageHeaderContent>
        </PageHeader>

        <div className="mb-6">
          <NewAutomationForm project={project} />
        </div>
      </PageContainer>
    </Page>
  );
}

function NewAutomationForm(props: { project: ProjectDocument }) {
  const { project } = props;
  const params = useProjectParams();
  invariant(params, "Project params are required");
  const client = useApolloClient();
  const navigate = useNavigate();

  const listURL = `${getProjectURL(params)}/automations`;
  const targets = useAutomationTargetsQuery();
  const testAction = useTestAction(project.id);

  return (
    <AutomationEditor
      projectBuildNames={project.buildNames}
      targets={targets}
      onTestAction={testAction}
      defaultValues={{ name: "", graph: createEmptyGraph() }}
      readOnly={false}
      submitLabel="Create rule"
      cancelHref={listURL}
      onSubmit={async ({ name, graph }) => {
        await client.mutate({
          mutation: CreateAutomationMutation,
          variables: { projectId: project.id, name, graph },
          update(cache, { data }) {
            const newAutomation = data?.createAutomationRule;
            if (!newAutomation) {
              return;
            }

            const projectIdInCache = cache.identify({
              __typename: "Project",
              id: project.id,
            });
            if (!projectIdInCache) {
              return;
            }

            cache.modify({
              id: projectIdInCache,
              fields: {
                automationRules(existingAutomationRules = {}) {
                  return {
                    ...existingAutomationRules,
                    edges: [
                      ...(existingAutomationRules.edges ?? []),
                      newAutomation,
                    ],
                    pageInfo: {
                      ...existingAutomationRules.pageInfo,
                      totalCount:
                        (existingAutomationRules.pageInfo?.totalCount ?? 0) + 1,
                    },
                  };
                },
              },
            });
          },
        });
        // Saving asked the rule's new addresses to confirm. Not awaited: the
        // next visit to the rule shows it.
        targets.refetch().catch(() => {});
        navigate(listURL, { replace: true });
      }}
    />
  );
}

export function Component() {
  const { permissions } = useProjectOutletContext();
  const hasAdminPermission = permissions.includes(ProjectPermission.Admin);

  if (!hasAdminPermission) {
    return <NotFound />;
  }

  return <NewAutomationPage />;
}
