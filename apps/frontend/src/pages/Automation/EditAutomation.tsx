import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import {
  CheckCircle2Icon,
  CircleDotIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react";
import { Helmet } from "react-helmet";
import { useNavigate } from "react-router";

import { DocumentType, graphql } from "@/gql";
import { AutomationActionRunStatus, ProjectPermission } from "@/gql/graphql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Card, CardBody, CardParagraph, CardTitle } from "@/ui/Card";
import { DialogTrigger } from "@/ui/Dialog";
import { Heading } from "@/ui/Heading";
import {
  EmptyStateDescription,
  Page,
  PageContainer,
  PageHeader,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { Modal } from "@/ui/Modal";

import { Time } from "../../ui/Time";
import { NotFound } from "../NotFound";
import { useProjectOutletContext } from "../Project/ProjectOutletContext";
import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import {
  useAutomationChannelsQuery,
  usePrefetchAutomationChannels,
} from "./ActionFields";
import { useAutomationParams } from "./AutomationParams";
import { DeleteAutomationDialog } from "./DeleteAutomation";
import { ACTIONS } from "./editor/actions";
import { AutomationEditor } from "./editor/AutomationEditor";
import { parseEditorGraph } from "./editor/graph";
import { useTestAction } from "./editor/NodePanel";

const AutomationRuleQuery = graphql(`
  query ProjectEditAutomation_automationRule(
    $accountSlug: String!
    $projectName: String!
    $id: String!
  ) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      buildNames
      account {
        id
        __typename
      }
    }

    automationRule(id: $id) {
      id
      name
      graph
      actionRuns {
        id
        createdAt
        actionName
        status
        completedAt
        failureReason
      }
    }
  }
`);

const UpdateAutomationMutation = graphql(`
  mutation EditAutomation_updateAutomation(
    $id: String!
    $name: String!
    $graph: JSONObject!
  ) {
    updateAutomationRule(input: { id: $id, name: $name, graph: $graph }) {
      id
      name
      on
      graph
    }
  }
`);

type AllDocument = DocumentType<typeof AutomationRuleQuery>;
type Project = NonNullable<AllDocument["project"]>;
type AutomationRule = NonNullable<AllDocument["automationRule"]>;

function EditAutomationForm(props: {
  automationRule: AutomationRule;
  project: Project;
  hasEditPermission: boolean;
}) {
  const { automationRule, project, hasEditPermission } = props;
  const params = useProjectParams();
  invariant(params, "Project params are required");
  const client = useApolloClient();
  const navigate = useNavigate();
  const listURL = `${getProjectURL(params)}/automations`;
  const channels = useAutomationChannelsQuery();
  const testAction = useTestAction(project.id);

  return (
    <AutomationEditor
      projectBuildNames={project.buildNames}
      channels={channels}
      onTestAction={testAction}
      defaultValues={{
        name: automationRule.name,
        graph: parseEditorGraph(automationRule.graph),
      }}
      readOnly={!hasEditPermission}
      submitLabel="Save changes"
      cancelHref={listURL}
      footerStart={
        hasEditPermission && (
          <DialogTrigger>
            <Button variant="destructive">
              <ButtonIcon>
                <Trash2Icon />
              </ButtonIcon>
              Delete
            </Button>
            <Modal>
              <DeleteAutomationDialog
                automationRuleId={automationRule.id}
                projectId={project.id}
                onCompleted={() => navigate(listURL, { replace: true })}
              />
            </Modal>
          </DialogTrigger>
        )
      }
      onSubmit={async ({ name, graph }) => {
        await client.mutate({
          mutation: UpdateAutomationMutation,
          variables: { id: automationRule.id, name, graph },
        });
        navigate(listURL, { replace: true });
      }}
    />
  );
}

export const AutomationActionRunStatusIcon = ({
  status,
}: {
  status: string;
}) => {
  const iconClassName = "shrink-0 size-3";

  switch (status) {
    case AutomationActionRunStatus.Aborted:
    case AutomationActionRunStatus.Failed:
    case AutomationActionRunStatus.Error:
      return (
        <>
          <XCircleIcon className={clsx(iconClassName, "text-danger-low")} />
          <span className="capitalize">{status}</span>
        </>
      );

    case AutomationActionRunStatus.Success:
      return (
        <>
          <CheckCircle2Icon
            className={clsx(iconClassName, "text-success-low")}
          />
          <span className="capitalize">{status}</span>
        </>
      );

    case AutomationActionRunStatus.Pending:
    case AutomationActionRunStatus.Progress:
      return (
        <>
          <CircleDotIcon className={clsx(iconClassName, "text-warning-low")} />
          <span className="capitalize">{status}</span>
        </>
      );

    default:
      throw new Error(`Unexpected status for AutomationActionRunId ${status}`);
  }
};

function ActionRunHistory(props: { automationRule: AutomationRule }) {
  const { automationRule } = props;

  if (!automationRule.actionRuns.length) {
    return (
      <EmptyStateDescription>
        No actions have been run yet.
      </EmptyStateDescription>
    );
  }

  return (
    <Card>
      <CardBody>
        <CardTitle>Recent action runs</CardTitle>
        <CardParagraph>
          Showing the 20 most recent actions triggered by this rule.
        </CardParagraph>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 text-left">Action</th>
                <th className="py-2 text-left">Status</th>
                <th className="py-2 text-left">Completed At</th>
                <th className="py-2 text-left">Failure Reason</th>
              </tr>
            </thead>
            <tbody>
              {automationRule.actionRuns.map((run) => {
                const action = ACTIONS.find(
                  (action) => action.type === run.actionName,
                );

                return (
                  <tr key={run.id} className="border-b align-top last:border-0">
                    <td className="py-2 font-medium">{action?.label}</td>
                    <td className="py-2">
                      <span className="flex items-center gap-2">
                        <AutomationActionRunStatusIcon status={run.status} />
                      </span>
                    </td>
                    <td className="py-2">
                      {run.completedAt ? (
                        <Time date={run.completedAt} />
                      ) : (
                        <span className="text-low">-</span>
                      )}
                    </td>
                    <td className="max-w-xs py-2 whitespace-pre-line">
                      {run.failureReason ? (
                        <span className="text-danger-low">
                          {run.failureReason}
                        </span>
                      ) : (
                        <span className="text-low">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

function AutomationPage() {
  const params = useAutomationParams();
  invariant(params, "Automation params are required");

  const { permissions } = useProjectOutletContext();
  const hasEditPermission = permissions.includes(ProjectPermission.Admin);

  usePrefetchAutomationChannels(params.accountSlug);
  const {
    data: { project, automationRule },
  } = useSuspenseQuery(AutomationRuleQuery, {
    variables: {
      accountSlug: params.accountSlug,
      projectName: params.projectName,
      id: params.automationId,
    },
  });

  if (!automationRule || project?.account?.__typename !== "Team") {
    return <NotFound />;
  }

  return (
    <Page>
      <Helmet>
        <title>
          {automationRule.name} • {params.accountSlug}/{params.projectName}
        </title>
      </Helmet>
      <PageContainer>
        <PageHeader>
          <PageHeaderContent>
            <Heading>{automationRule.name}</Heading>
            <PageHeaderHeadline>
              Edit what triggers this rule and the steps it runs, and see its
              recent action runs.
            </PageHeaderHeadline>
          </PageHeaderContent>
        </PageHeader>
        <div className="mb-6 flex flex-col gap-6">
          <EditAutomationForm
            automationRule={automationRule}
            project={project}
            hasEditPermission={hasEditPermission}
          />
          <ActionRunHistory automationRule={automationRule} />
        </div>
      </PageContainer>
    </Page>
  );
}

export function Component() {
  const params = useAutomationParams();
  invariant(params, "Automation params are required");
  const { permissions } = useProjectOutletContext();
  const hasReadPermission = permissions.includes(
    ProjectPermission.ViewSettings,
  );

  if (!hasReadPermission) {
    return <NotFound />;
  }

  return <AutomationPage />;
}
