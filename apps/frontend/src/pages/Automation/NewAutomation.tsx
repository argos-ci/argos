import { useState } from "react";
import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Helmet } from "react-helmet";
import { useSearchParams } from "react-router";

import { graphql, type DocumentType } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { LinkButton } from "@/ui/Button";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";

import { NotFound } from "../NotFound";
import { useProjectOutletContext } from "../Project/ProjectOutletContext";
import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import { usePrefetchAutomationTargets } from "./ActionFields";
import { AutomationRecipes } from "./AutomationRecipes";
import { AutomationEditor } from "./editor/AutomationEditor";
import { createEmptyGraph } from "./editor/graph";
import { getAutomationRecipe, type AutomationRecipe } from "./editor/recipes";
import { useAutomationEditorPage } from "./useAutomationEditorPage";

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
      name
      active
      on
      graph
      lastAutomationRun {
        id
      }
    }
  }
`);

function NewAutomationPage() {
  const params = useProjectParams();
  invariant(params, "Project params are required");

  usePrefetchAutomationTargets();
  const [searchParams] = useSearchParams();
  const recipe = getAutomationRecipe(searchParams.get("recipe"));
  const newURL = `${getProjectURL(params)}/automations/new`;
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
          New automation • {params.accountSlug}/{params.projectName}
        </title>
      </Helmet>
      <PageContainer>
        <PageHeader>
          <PageHeaderContent>
            <Heading>New automation</Heading>
            <PageHeaderHeadline>
              Start from a recipe, or choose what triggers the rule and add the
              steps it runs.
            </PageHeaderHeadline>
          </PageHeaderContent>
          {recipe && (
            <PageHeaderActions>
              <LinkButton href={newURL} variant="secondary">
                Start from scratch
              </LinkButton>
            </PageHeaderActions>
          )}
        </PageHeader>

        <AutomationRecipes
          className="mb-6"
          currentId={recipe?.id}
          getHref={(recipeId) => `${newURL}?recipe=${recipeId}`}
        />

        <div className="mb-6">
          {/* Keyed: picking another recipe starts the editor over. */}
          <NewAutomationForm
            key={recipe?.id ?? "scratch"}
            project={project}
            recipe={recipe}
          />
        </div>
      </PageContainer>
    </Page>
  );
}

function NewAutomationForm(props: {
  project: ProjectDocument;
  recipe: AutomationRecipe | null;
}) {
  const { project, recipe } = props;
  const client = useApolloClient();
  const page = useAutomationEditorPage(project.id);
  const [defaultValues] = useState(() =>
    recipe
      ? { name: recipe.name, graph: recipe.createGraph() }
      : { name: "", graph: createEmptyGraph() },
  );

  return (
    <AutomationEditor
      {...page.editorProps}
      projectBuildNames={project.buildNames}
      defaultValues={defaultValues}
      revealProblems={recipe !== null}
      submitLabel="Create rule"
      onSubmit={async ({ name, graph }) => {
        const { data } = await client.mutate({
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
        invariant(data, "A rule was created without the API returning it");
        page.onCreated(data.createAutomationRule.id);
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
