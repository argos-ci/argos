import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useApolloClient } from "@apollo/client/react";
import {
  AutomationEventSchema,
  AutomationEvents,
} from "@argos/schemas/automation-event";
import { AutomationConditionGroupSchema } from "@argos/schemas/automation-graph";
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
import {
  AutomationActionSchema,
  getAutomationEventLabel,
  type AutomationAction,
} from "@/util/automation";

import { ActionFields } from "../ActionFields";
import { ConditionGroupFields } from "../ConditionFields";
import { getActionDefinition } from "./actions";
import type { EditorBranchStep, EditorGraph, EditorPath } from "./graph";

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
  const onFormChange = useEffectEvent(() => onChange(form.getValues()));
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

function PanelHeader(props: {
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

const EventsSchema = z.object({
  events: z
    .array(AutomationEventSchema)
    .min(1, { message: "Select at least one event" }),
});

type Trigger = EditorGraph["trigger"];

export function TriggerPanel(props: {
  trigger: Trigger;
  projectBuildNames: string[];
  showErrors: boolean;
  onChange: (changes: Partial<Trigger>) => void;
}) {
  const { trigger, projectBuildNames, showErrors, onChange } = props;
  const eventsForm = useForm({
    resolver: zodResolver(EventsSchema),
    defaultValues: { events: trigger.events },
    mode: "onChange",
  });
  const whenForm = useForm({
    resolver: zodResolver(AutomationConditionGroupSchema),
    defaultValues: trigger.when,
    mode: "onChange",
  });
  useSyncForm(eventsForm, ({ events }) => onChange({ events }), showErrors);
  useSyncForm(whenForm, (when) => onChange({ when }), showErrors);

  return (
    <>
      <PanelHeader icon={<ZapIcon />} title="Trigger">
        Runs the steps below when one of these events happens.
      </PanelHeader>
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
      <PanelSection title="Only when">
        <ConditionGroupFields
          form={whenForm}
          projectBuildNames={projectBuildNames}
        />
      </PanelSection>
    </>
  );
}

const ActionFormSchema = z.object({ action: AutomationActionSchema });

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
  form: UseFormReturn<{ action: AutomationAction }>;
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
  action: AutomationAction;
  event: string | undefined;
  projectId: string;
  showErrors: boolean;
  readOnly: boolean;
  onChange: (action: AutomationAction) => void;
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
      <PanelHeader icon={<definition.icon />} title={definition.label} />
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
      <PanelHeader icon={<SplitIcon />} title="Branch">
        Runs the first path whose conditions match. Otherwise runs when none
        does.
      </PanelHeader>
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

const PathNameSchema = z.object({
  name: z
    .string()
    .min(1, { message: "Name this path" })
    .max(100, { message: "Must be 100 characters or less" }),
});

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
    resolver: zodResolver(PathNameSchema),
    defaultValues: { name: path.name },
    mode: "onChange",
  });
  const whenForm = useForm({
    resolver: zodResolver(AutomationConditionGroupSchema),
    defaultValues: path.when,
    mode: "onChange",
  });
  useSyncForm(nameForm, ({ name }) => onChange({ name }), showErrors);
  useSyncForm(whenForm, (when) => onChange({ when }), showErrors);

  return (
    <>
      <PanelHeader icon={<SplitIcon />} title="Path">
        Runs its steps when its conditions match, unless a path before it
        matched first.
      </PanelHeader>
      <FormTextInput
        control={nameForm.control}
        {...nameForm.register("name")}
        label="Name"
        placeholder="Release branches"
      />
      <PanelSection title="Runs when">
        <ConditionGroupFields
          form={whenForm}
          projectBuildNames={projectBuildNames}
        />
      </PanelSection>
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
