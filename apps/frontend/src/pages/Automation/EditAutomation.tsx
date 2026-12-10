import { useRef, useState } from "react";
import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { invariant } from "@argos/util/invariant";
import { Trash2Icon } from "lucide-react";
import { Helmet } from "react-helmet";
import { useNavigate } from "react-router";

import { DocumentType, graphql } from "@/gql";
import { ProjectPermission } from "@/gql/graphql";
import { Button, ButtonIcon } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Heading } from "@/ui/Heading";
import {
  Page,
  PageContainer,
  PageHeader,
  PageHeaderContent,
  PageHeaderHeadline,
} from "@/ui/Layout";
import { Modal } from "@/ui/Modal";
import { getScrollBehavior } from "@/util/motion";

import { NotFound } from "../NotFound";
import { useProjectOutletContext } from "../Project/ProjectOutletContext";
import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import {
  useAutomationTargetsQuery,
  usePrefetchAutomationTargets,
} from "./ActionFields";
import { useAutomationParams } from "./AutomationParams";
import { DeleteAutomationDialog } from "./DeleteAutomation";
import { AutomationEditor } from "./editor/AutomationEditor";
import { parseEditorGraph } from "./editor/graph";
import { useTestAction } from "./editor/NodePanel";
import { toEditorRun } from "./editor/run-view";
import { RunHistory } from "./RunHistory";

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
      runs {
        id
        createdAt
        event
        status
        visitedNodeIds
        waitStepId
        waitUntil
        cancelReason
        build {
          id
          number
          branch
        }
        actionRuns {
          id
          stepId
          actionName
          status
          failureReason
          completedAt
        }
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
  runId: string | null;
  onRunIdChange: (runId: string | null) => void;
}) {
  const { automationRule, project, hasEditPermission, runId, onRunIdChange } =
    props;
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
      runs={{
        list: automationRule.runs.flatMap((run) => toEditorRun(run) ?? []),
        shownId: runId,
        onShow: onRunIdChange,
      }}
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
        // Saving asked the rule's new addresses to confirm. Not awaited: the
        // next visit to the rule shows it.
        targets.refetch().catch(() => {});
        navigate(listURL, { replace: true });
      }}
    />
  );
}

function AutomationPage() {
  const params = useAutomationParams();
  invariant(params, "Automation params are required");

  const { permissions } = useProjectOutletContext();
  const hasEditPermission = permissions.includes(ProjectPermission.Admin);
  const [runId, setRunId] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  usePrefetchAutomationTargets();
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

  function showRun(runId: string) {
    setRunId(runId);
    invariant(editorRef.current, "A run was shown before the editor mounted");
    editorRef.current.scrollIntoView({
      block: "start",
      behavior: getScrollBehavior(),
    });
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
              recent runs.
            </PageHeaderHeadline>
          </PageHeaderContent>
        </PageHeader>
        <div className="mb-6 flex flex-col gap-6">
          <div ref={editorRef} className="scroll-mt-4">
            <EditAutomationForm
              automationRule={automationRule}
              project={project}
              hasEditPermission={hasEditPermission}
              runId={runId}
              onRunIdChange={setRunId}
            />
          </div>
          <RunHistory runs={automationRule.runs} onShow={showRun} />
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
