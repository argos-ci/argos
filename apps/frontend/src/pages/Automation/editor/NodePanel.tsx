import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useApolloClient } from "@apollo/client/react";
import { AutomationActionInputSchema } from "@argos/schemas/automation-action";
import {
  AutomationEvents,
  type AutomationEvent,
} from "@argos/schemas/automation-event";
import {
  AutomationBranchPathConditionGroupInputSchema,
  AutomationBranchPathNameSchema,
  AutomationConditionGroupSchema,
  AutomationEventsInputSchema,
  MAX_AUTOMATION_BRANCH_PATHS,
} from "@argos/schemas/automation-graph";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckIcon,
  SendIcon,
  SplitIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import { useForm, type FieldValues, type UseFormReturn } from "react-hook-form";
import { z } from "zod/v4";

import { graphql } from "@/gql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { CheckboxGroupField } from "@/ui/CheckboxGroup";
import { FieldError } from "@/ui/FieldError";
import { handleFormError } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { FormTextInput } from "@/ui/FormTextInput";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { getAutomationEventLabel } from "@/util/automation";

import { ActionFields, type ActionForm } from "../ActionFields";
import { ConditionGroupFields, ConditionMatchField } from "../ConditionFields";
import { getActionDefinition } from "./actions";
import {
  getPathName,
  type EditorAction,
  type EditorBranchStep,
  type EditorGraph,
  type EditorPath,
} from "./graph";
import type { StepRunResult } from "./run-view";
import { ActionRunResult } from "./runs";

/**
 * Keep a node's form and the graph in step: every change to the form is
 * written to the graph, and once a save failed, the form shows what is
 * missing without waiting for a change.
 */
function useSyncForm<TValues extends FieldValues>(
  form: UseFormReturn<TValues, unknown, unknown>,
  onChange: (values: TValues) => void,
  showErrors: boolean,
) {
  // A copy: react-hook-form mutates the objects `getValues` returns.
  const onFormChange = useEffectEvent(() =>
    onChange(structuredClone(form.getValues())),
  );
  useEffect(() => {
    const subscription = form.watch(() => onFormChange());
    return () => subscription.unsubscribe();
  }, [form]);
  useEffect(() => {
    if (showErrors) {
      void form.trigger();
    }
  }, [form, showErrors]);
}

function NodePanelHeader(props: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-base font-semibold [&_svg]:size-4">
        {props.icon}
        {props.title}
      </div>
      {props.children && <p className="text-low text-sm">{props.children}</p>}
    </div>
  );
}

function PanelSection(props: {
  title: string;
  /** A small control beside the title, such as the conditions' match. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      {/* As tall as a small control, so one appearing moves nothing. */}
      <div className="flex h-7 items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{props.title}</h3>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

const EventsFormSchema = z.object({ events: AutomationEventsInputSchema });

type ConditionGroup = EditorGraph["trigger"]["when"];

/** The conditions of a trigger or a path, in a form of their own. */
function ConditionGroupSection(props: {
  title: string;
  /** What the conditions must be to save, as a path needs one at least. */
  schema: typeof AutomationConditionGroupSchema;
  when: ConditionGroup;
  projectBuildNames: string[];
  events: AutomationEvent[];
  showErrors: boolean;
  onChange: (when: ConditionGroup) => void;
}) {
  const {
    title,
    schema,
    when,
    projectBuildNames,
    events,
    showErrors,
    onChange,
  } = props;
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: when,
    mode: "onChange",
  });
  useSyncForm(form, onChange, showErrors);
  const conditionCount = form.watch("conditions").length;
  return (
    <PanelSection
      title={title}
      action={conditionCount > 1 && <ConditionMatchField form={form} />}
    >
      <ConditionGroupFields
        form={form}
        projectBuildNames={projectBuildNames}
        events={events}
      />
    </PanelSection>
  );
}

type Trigger = EditorGraph["trigger"];

export function TriggerPanel(props: {
  trigger: Trigger;
  projectBuildNames: string[];
  showErrors: boolean;
  onChange: (changes: Partial<Trigger>) => void;
}) {
  const { trigger, projectBuildNames, showErrors, onChange } = props;
  const eventsForm = useForm({
    resolver: zodResolver(EventsFormSchema),
    defaultValues: { events: trigger.events },
    mode: "onChange",
  });
  useSyncForm(eventsForm, ({ events }) => onChange({ events }), showErrors);

  return (
    <>
      <NodePanelHeader icon={<ZapIcon />} title="Trigger">
        Runs the steps below when one of these events happens.
      </NodePanelHeader>
      <PanelSection title="Events">
        <CheckboxGroupField
          control={eventsForm.control}
          name="events"
          aria-label="Events"
          className="text-sm"
        >
          {Object.values(AutomationEvents).map((event) => (
            <Checkbox key={event} value={event}>
              {getAutomationEventLabel(event)}
            </Checkbox>
          ))}
          <FieldError />
        </CheckboxGroupField>
      </PanelSection>
      <ConditionGroupSection
        title="Only when"
        schema={AutomationConditionGroupSchema}
        when={trigger.when}
        projectBuildNames={projectBuildNames}
        events={trigger.events}
        showErrors={showErrors}
        onChange={(when) => onChange({ when })}
      />
    </>
  );
}

const ActionFormSchema = z.object({ action: AutomationActionInputSchema });

const TestAutomationMutation = graphql(`
  mutation NodePanel_testAutomation(
    $event: String!
    $projectId: String!
    $actions: [AutomationActionInput!]!
  ) {
    testAutomation(
      input: { event: $event, projectId: $projectId, actions: $actions }
    )
  }
`);

/** Post what an action would, for an event the trigger reacts to. */
export type TestAction = (args: {
  event: string;
  action: EditorAction;
}) => Promise<void>;

/** The test a page hands the editor, sent to the project's channels. */
export function useTestAction(projectId: string): TestAction {
  const client = useApolloClient();
  return async ({ event, action }) => {
    await client.mutate({
      mutation: TestAutomationMutation,
      variables: { event, projectId, actions: [action] },
    });
  };
}

function TestActionButton(props: {
  form: ActionForm;
  event: string | undefined;
  onTest: TestAction;
}) {
  const { form, event, onTest } = props;
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");

  useEffect(() => {
    if (status !== "sent") {
      return;
    }
    const timeout = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timeout);
  }, [status]);

  async function send() {
    if (!event || !(await form.trigger())) {
      return;
    }
    setStatus("sending");
    try {
      await onTest({ event, action: form.getValues("action") });
      setStatus("sent");
      toast.success("Test notification sent", {
        id: "automation-test-notification",
      });
    } catch (error) {
      setStatus("idle");
      handleFormError(form, error, {
        // The API tests a list of actions; this form holds one.
        mapField: (field) => field.replace(/^actions\.\d+\./, "action."),
      });
    }
  }

  const button = (
    <Button
      variant="secondary"
      disabled={!event}
      pending={status === "sending"}
      onClick={() => void send()}
    >
      {/* Always one icon, the button's spinner while sending, so the button
          keeps its width and the one beside it stays put. */}
      {status !== "sending" && (
        <ButtonIcon>
          {status === "sent" ? (
            <CheckIcon className="text-success-low" />
          ) : (
            <SendIcon />
          )}
        </ButtonIcon>
      )}
      Send test notification
    </Button>
  );

  if (!event) {
    return (
      <Tooltip content="Select an event in the trigger first">{button}</Tooltip>
    );
  }
  return button;
}

export function ActionPanel(props: {
  action: EditorAction;
  event: string | undefined;
  showErrors: boolean;
  readOnly: boolean;
  onChange: (action: EditorAction) => void;
  onTest: TestAction;
  onRemove: () => void;
  /** What the action did in the run shown on the canvas. */
  run?: StepRunResult | null;
}) {
  const {
    action,
    event,
    showErrors,
    readOnly,
    onChange,
    onTest,
    onRemove,
    run,
  } = props;
  const definition = getActionDefinition(action.type);
  const form = useForm({
    resolver: zodResolver(ActionFormSchema),
    defaultValues: { action },
    mode: "onChange",
  });
  useSyncForm(form, (values) => onChange(values.action), showErrors);

  return (
    <>
      <NodePanelHeader icon={<definition.icon />} title={definition.label} />
      {run && <ActionRunResult result={run} />}
      <ActionFields form={form} />
      {!readOnly && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {definition.testable && (
              <TestActionButton form={form} event={event} onTest={onTest} />
            )}
            <Button variant="secondary" onClick={onRemove}>
              <ButtonIcon>
                <Trash2Icon />
              </ButtonIcon>
              Remove step
            </Button>
          </div>
          {/* Below the buttons: a failed test leaves them where they were. */}
          <FormRootError control={form.control} />
        </div>
      )}
    </>
  );
}

export function BranchPanel(props: {
  branch: EditorBranchStep;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onAddPath: () => void;
  onRemove: () => void;
}) {
  const { branch, readOnly, onSelect, onAddPath, onRemove } = props;
  const isFull = branch.paths.length >= MAX_AUTOMATION_BRANCH_PATHS;
  return (
    <>
      <NodePanelHeader icon={<SplitIcon />} title="Branch">
        Runs the first path whose conditions match. Otherwise runs when none
        does.
      </NodePanelHeader>
      <PanelSection title="Paths">
        <div className="flex flex-col gap-1">
          {branch.paths.map((path) => (
            <Button
              key={path.id}
              variant="secondary"
              className="justify-start"
              onClick={() => onSelect(path.id)}
            >
              <span className="truncate">{getPathName(path)}</span>
            </Button>
          ))}
        </div>
      </PanelSection>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Tooltip
            content={
              isFull
                ? `A branch has ${MAX_AUTOMATION_BRANCH_PATHS} paths at most`
                : null
            }
          >
            <Button variant="secondary" disabled={isFull} onClick={onAddPath}>
              Add path
            </Button>
          </Tooltip>
          <Button variant="secondary" onClick={onRemove}>
            <ButtonIcon>
              <Trash2Icon />
            </ButtonIcon>
            Remove branch and its steps
          </Button>
        </div>
      )}
    </>
  );
}

const PathNameFormSchema = z.object({ name: AutomationBranchPathNameSchema });

export function PathPanel(props: {
  path: EditorPath;
  canRemove: boolean;
  projectBuildNames: string[];
  /** The trigger's events, which say what the conditions can test. */
  events: AutomationEvent[];
  showErrors: boolean;
  readOnly: boolean;
  onChange: (changes: Partial<Pick<EditorPath, "name" | "when">>) => void;
  onRemove: () => void;
}) {
  const {
    path,
    canRemove,
    projectBuildNames,
    events,
    showErrors,
    readOnly,
    onChange,
    onRemove,
  } = props;
  const nameForm = useForm({
    resolver: zodResolver(PathNameFormSchema),
    defaultValues: { name: path.name },
    mode: "onChange",
  });
  useSyncForm(nameForm, ({ name }) => onChange({ name }), showErrors);

  return (
    <>
      <NodePanelHeader icon={<SplitIcon />} title="Path">
        Runs its steps when its conditions match, unless a path before it
        matched first.
      </NodePanelHeader>
      <FormTextInput
        control={nameForm.control}
        {...nameForm.register("name")}
        label="Name"
        placeholder="Release branches"
      />
      <ConditionGroupSection
        title="Runs when"
        schema={AutomationBranchPathConditionGroupInputSchema}
        when={path.when}
        projectBuildNames={projectBuildNames}
        events={events}
        showErrors={showErrors}
        onChange={(when) => onChange({ when })}
      />
      {!readOnly && (
        <div>
          <Tooltip
            content={canRemove ? null : "A branch keeps at least one path"}
          >
            <Button
              variant="secondary"
              disabled={!canRemove}
              onClick={onRemove}
            >
              <ButtonIcon>
                <Trash2Icon />
              </ButtonIcon>
              Remove path and its steps
            </Button>
          </Tooltip>
        </div>
      )}
    </>
  );
}
