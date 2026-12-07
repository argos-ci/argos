import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useApolloClient } from "@apollo/client/react";
import { AutomationActionInputSchema } from "@argos/schemas/automation-action";
import { AutomationEvents } from "@argos/schemas/automation-event";
import {
  AutomationBranchPathNameSchema,
  AutomationConditionGroupSchema,
  AutomationEventsInputSchema,
} from "@argos/schemas/automation-graph";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckIcon, SplitIcon, ZapIcon } from "lucide-react";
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
import { ConditionGroupFields } from "../ConditionFields";
import { getActionDefinition } from "./actions";
import type {
  EditorAction,
  EditorBranchStep,
  EditorGraph,
  EditorPath,
} from "./graph";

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

function PanelSection(props: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{props.title}</h3>
      {props.children}
    </section>
  );
}

const EventsFormSchema = z.object({ events: AutomationEventsInputSchema });

type ConditionGroup = EditorGraph["trigger"]["when"];

/** The conditions of a trigger or a path, in a form of their own. */
function ConditionGroupSection(props: {
  title: string;
  when: ConditionGroup;
  projectBuildNames: string[];
  showErrors: boolean;
  onChange: (when: ConditionGroup) => void;
}) {
  const { title, when, projectBuildNames, showErrors, onChange } = props;
  const form = useForm({
    resolver: zodResolver(AutomationConditionGroupSchema),
    defaultValues: when,
    mode: "onChange",
  });
  useSyncForm(form, onChange, showErrors);
  return (
    <PanelSection title={title}>
      <ConditionGroupFields form={form} projectBuildNames={projectBuildNames} />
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
        when={trigger.when}
        projectBuildNames={projectBuildNames}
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

function TestActionButton(props: {
  form: ActionForm;
  projectId: string;
  event: string | undefined;
}) {
  const { form, projectId, event } = props;
  const client = useApolloClient();
  const [isSent, setIsSent] = useState(false);

  useEffect(() => {
    if (!isSent) {
      return;
    }
    const timeout = setTimeout(() => setIsSent(false), 2000);
    return () => clearTimeout(timeout);
  }, [isSent]);

  const button = (
    <Button
      variant="secondary"
      disabled={!event}
      onAsyncAction={async () => {
        if (!event || !(await form.trigger())) {
          return;
        }
        try {
          await client.mutate({
            mutation: TestAutomationMutation,
            variables: {
              event,
              projectId,
              actions: [form.getValues("action")],
            },
          });
          setIsSent(true);
          toast.success("Test notification sent", {
            id: "automation-test-notification",
          });
        } catch (error) {
          handleFormError(form, error);
        }
      }}
    >
      {isSent && (
        <ButtonIcon>
          <CheckIcon className="text-success-low" />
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
  projectId: string;
  showErrors: boolean;
  readOnly: boolean;
  onChange: (action: EditorAction) => void;
  onRemove: () => void;
}) {
  const { action, event, projectId, showErrors, readOnly, onChange, onRemove } =
    props;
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
      <ActionFields form={form} />
      <FormRootError control={form.control} />
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <TestActionButton form={form} projectId={projectId} event={event} />
          <Button variant="secondary" onClick={onRemove}>
            Remove step
          </Button>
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
              <span className="truncate">{path.name || "Unnamed path"}</span>
            </Button>
          ))}
        </div>
      </PanelSection>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onAddPath}>
            Add path
          </Button>
          <Button variant="secondary" onClick={onRemove}>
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
  showErrors: boolean;
  readOnly: boolean;
  onChange: (changes: Partial<Pick<EditorPath, "name" | "when">>) => void;
  onRemove: () => void;
}) {
  const {
    path,
    canRemove,
    projectBuildNames,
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
        when={path.when}
        projectBuildNames={projectBuildNames}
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
              Remove path and its steps
            </Button>
          </Tooltip>
        </div>
      )}
    </>
  );
}
