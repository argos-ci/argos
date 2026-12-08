import { useRef, useState } from "react";
import {
  useApolloClient,
  useSubscription,
  useSuspenseQuery,
} from "@apollo/client/react";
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
import { prefersReducedMotion } from "@/util/motion";

import { NotFound } from "../NotFound";
import { useProjectOutletContext } from "../Project/ProjectOutletContext";
import { getProjectURL, useProjectParams } from "../Project/ProjectParams";
import {
  useAutomationChannelsQuery,
  usePrefetchAutomationChannels,
} from "./ActionFields";
import { useAutomationParams } from "./AutomationParams";
import { DeleteAutomationDialog } from "./DeleteAutomation";
import { AutomationEditor } from "./editor/AutomationEditor";
import { parseEditorGraph } from "./editor/graph";
import { useTestAction } from "./editor/NodePanel";
import { toEditorRun } from "./editor/run-view";
import { RunHistory } from "./RunHistory";

graphql(`
  fragment EditAutomation_AutomationRun on AutomationRun {
    id
    createdAt
    event
    status
    visitedNodeIds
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
`);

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
        ...EditAutomation_AutomationRun
      }
    }
  }
`);

/** Runs start and their actions settle while the page is open. */
const RunsChangedSubscription = graphql(`
  subscription EditAutomation_runsChanged($automationRuleId: ID!) {
    automationRuleRunsChanged(automationRuleId: $automationRuleId) {
      id
      runs {
        ...EditAutomation_AutomationRun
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
  const channels = useAutomationChannelsQuery();
  const testAction = useTestAction(project.id);

  return (
    <AutomationEditor
      projectBuildNames={project.buildNames}
      channels={channels}
      onTestAction={testAction}
      runs={automationRule.runs.flatMap((run) => toEditorRun(run) ?? [])}
      runId={runId}
      onRunIdChange={onRunIdChange}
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

function AutomationPage() {
  const params = useAutomationParams();
  invariant(params, "Automation params are required");

  const { permissions } = useProjectOutletContext();
  const hasEditPermission = permissions.includes(ProjectPermission.Admin);
  const [runId, setRunId] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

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

  useSubscription(RunsChangedSubscription, {
    variables: { automationRuleId: params.automationId },
    skip: !automationRule,
  });

  if (!automationRule || project?.account?.__typename !== "Team") {
    return <NotFound />;
  }

  function showRun(runId: string) {
    setRunId(runId);
    invariant(editorRef.current, "A run was shown before the editor mounted");
    editorRef.current.scrollIntoView({
      block: "start",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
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
