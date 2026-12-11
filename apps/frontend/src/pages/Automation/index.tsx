import { useMemo } from "react";
import { useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { FilterIcon, PlusCircleIcon, SendIcon, ZapIcon } from "lucide-react";

import { AutomationsIllustration } from "@/containers/EmptyStateIllustrations";
import { DocumentType, graphql } from "@/gql";
import { ButtonIcon, LinkButton, LinkButtonProps } from "@/ui/Button";
import { Heading } from "@/ui/Heading";
import {
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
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

import { NotFound } from "../NotFound";
import {
  getProjectURL,
  useProjectParams,
  type ProjectParams,
} from "../Project/ProjectParams";
import { ProjectTitle } from "../Project/ProjectTitle";
import {
  AutomationRulesList,
  DeleteAutomation,
  useDeleteAutomationState,
} from "./AutomationRulesList";
import { useSetAutomationActive } from "./AutomationStatus";

const ProjectQuery = graphql(`
  query ProjectAutomations_project_Automations(
    $accountSlug: String!
    $projectName: String!
    $after: Int!
    $first: Int!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      account {
        __typename
        id
        msTeamsWebhooks {
          id
          name
        }
        discordWebhooks {
          id
          name
        }
      }
      automationRules(first: $first, after: $after) {
        pageInfo {
          totalCount
          hasNextPage
        }
        edges {
          id
          name
          active
          on
          graph
          lastAutomationRun {
            id
            createdAt
            status
            actionRuns {
              id
              createdAt
              actionName
              status
              completedAt
            }
          }
        }
      }
    }
  }
`);

type ProjectDocument = NonNullable<
  DocumentType<typeof ProjectQuery>["project"]
>;

type AutomationRuleConnection = NonNullable<ProjectDocument["automationRules"]>;

export type AutomationRule = AutomationRuleConnection["edges"][number];

function AddAutomationButton(
  props: Omit<LinkButtonProps, "children" | "href"> & {
    params: ProjectParams;
    children: string;
  },
) {
  const { params, children, ...rest } = props;
  return (
    <LinkButton href={`${getProjectURL(params)}/automations/new`} {...rest}>
      <ButtonIcon>
        <PlusCircleIcon />
      </ButtonIcon>
      {children}
    </LinkButton>
  );
}

function PageContent(props: { params: ProjectParams }) {
  const { params } = props;
  const {
    data: { project },
  } = useSuspenseQuery(ProjectQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      after: 0,
      first: 50,
    },
  });

  const automationRuleConnection = project?.automationRules;
  const account = project?.account;

  if (!project || !automationRuleConnection || account?.__typename !== "Team") {
    return <NotFound />;
  }

  return (
    <PageContainer>
      <PageContentFound
        params={params}
        projectId={project.id}
        account={account}
        automationRules={automationRuleConnection}
      />
    </PageContainer>
  );
}

function PageContentFound(props: {
  params: ProjectParams;
  projectId: string;
  account: NonNullable<ProjectDocument["account"]>;
  automationRules: AutomationRuleConnection;
}) {
  const { params, projectId, account, automationRules } = props;

  const deleteAutomationState = useDeleteAutomationState();
  const setAutomationActive = useSetAutomationActive();
  const channelNames = useMemo(
    () =>
      Object.fromEntries(
        [...account.msTeamsWebhooks, ...account.discordWebhooks].map(
          (webhook) => [webhook.id, webhook.name],
        ),
      ),
    [account],
  );

  return (
    <>
      {automationRules.pageInfo.totalCount === 0 ? (
        <EmptyState>
          <EmptyStateIllustration>
            <AutomationsIllustration />
          </EmptyStateIllustration>
          <Heading>No automations yet</Heading>
          <EmptyStateDescription>
            An automation watches for something happening on this project and
            reacts to it, so nobody has to notice and relay it by hand.
          </EmptyStateDescription>
          <EmptyStateActions>
            <AddAutomationButton params={params}>
              New automation
            </AddAutomationButton>
          </EmptyStateActions>
          <EmptyStateLearnMore href="https://argos-ci.com/docs/learn/review-workflow/automations" />
          <EmptyStateSteps>
            <EmptyStateStep
              icon={<ZapIcon />}
              step="When"
              title="Pick a trigger"
            >
              A build completes or is reviewed, a test regresses, or on a
              schedule.
            </EmptyStateStep>
            <EmptyStateStep
              icon={<FilterIcon />}
              step="If"
              title="Narrow it down"
            >
              Conditions on branch, build name and more.
            </EmptyStateStep>
            <EmptyStateStep icon={<SendIcon />} step="Then" title="Act on it">
              Post in Slack, Teams or Discord, send an email, call a webhook or
              request a review.
            </EmptyStateStep>
          </EmptyStateSteps>
        </EmptyState>
      ) : (
        <>
          <PageHeader>
            <PageHeaderContent>
              <Heading>Automations</Heading>
              <PageHeaderHeadline>
                Set up rules to trigger actions or notifications when specific
                events happen in your project.
              </PageHeaderHeadline>
            </PageHeaderContent>
            <PageHeaderActions>
              <AddAutomationButton params={params} variant="secondary">
                New automation
              </AddAutomationButton>
            </PageHeaderActions>
          </PageHeader>
          {/* On a phone the header above takes half the screen: the table keeps
              three quarters of the visible height, and the page scrolls to it.
              The table keeps a minimum width too and scrolls sideways inside
              this box, which holds the screen width. */}
          <div className="relative flex-1 max-md:min-h-[75dvh] max-md:overflow-x-auto">
            <AutomationRulesList
              automationRules={automationRules.edges}
              params={params}
              channelNames={channelNames}
              onDelete={deleteAutomationState.setDeleted}
              onSetActive={(automationRule, active) =>
                setAutomationActive(automationRule.id, active)
              }
            />
          </div>
        </>
      )}
      {/* When we delete the last automation we want to preserve the animation*/}
      <DeleteAutomation state={deleteAutomationState} projectId={projectId} />
    </>
  );
}

export function Component() {
  const params = useProjectParams();
  invariant(params, "Project params are required");

  return (
    <Page>
      <ProjectTitle params={params}>Automations</ProjectTitle>
      <PageContent params={params} />
    </Page>
  );
}
