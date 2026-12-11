import {
  useEffect,
  useEffectEvent,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useApolloClient } from "@apollo/client/react";
import { AutomationActionInputSchema } from "@argos/schemas/automation-action";
import {
  AutomationEvents,
  BUILD_AUTOMATION_EVENTS,
  type AutomationEvent,
} from "@argos/schemas/automation-event";
import {
  AutomationBranchPathConditionGroupInputSchema,
  AutomationBranchPathNameSchema,
  AutomationConditionGroupSchema,
  AutomationEventsInputSchema,
  checkAutomationStepEndsPath,
  MAX_AUTOMATION_BRANCH_PATHS,
  MAX_AUTOMATION_WAIT_MINUTES,
} from "@argos/schemas/automation-graph";
import {
  AutomationScheduleSchema,
  type AutomationSchedule,
} from "@argos/schemas/automation-schedule";
import { assertNever } from "@argos/util/assertNever";
import { zodResolver } from "@hookform/resolvers/zod";
import { clsx } from "clsx";
import {
  CheckIcon,
  ClockIcon,
  CopyIcon,
  HourglassIcon,
  SendIcon,
  SplitIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import {
  useForm,
  type Control,
  type FieldValues,
  type UseFormReturn,
} from "react-hook-form";
import { z } from "zod/v4";

import { graphql } from "@/gql";
import { Button, ButtonIcon } from "@/ui/Button";
import { Callout } from "@/ui/Callout";
import { Checkbox } from "@/ui/Checkbox";
import { CheckboxGroupField } from "@/ui/CheckboxGroup";
import { ErrorMessage } from "@/ui/ErrorMessage";
import { FieldError } from "@/ui/FieldError";
import { FieldHint } from "@/ui/FieldHint";
import { handleFormError } from "@/ui/Form";
import { FormRootError } from "@/ui/FormRootError";
import { FormTextInput } from "@/ui/FormTextInput";
import { Label } from "@/ui/Label";
import { ListBox, ListBoxItem } from "@/ui/ListBox";
import { RadioOption, RadioOptionGroup } from "@/ui/RadioOption";
import { SelectButton, SelectField, SelectValue } from "@/ui/Select";
import { TextInput } from "@/ui/TextInput";
import { toast } from "@/ui/Toaster";
import { Tooltip } from "@/ui/Tooltip";
import { useFormFieldState } from "@/ui/useFormFieldState";
import { getAutomationEventLabel } from "@/util/automation";

import { ActionFields, useActionTest, type ActionForm } from "../ActionFields";
import { ConditionGroupFields, ConditionMatchField } from "../ConditionFields";
import { getActionDefinition } from "./actions";
import {
  DURATION_UNITS,
  formatWaitDuration,
  getUnitName,
  toDuration,
  toMinutes,
} from "./duration";
import {
  formatEventPlace,
  getPathName,
  getWaitMinutes,
  type EditorAction,
  type EditorBranchStep,
  type EditorGraph,
  type EditorPath,
  type EditorStep,
  type EditorWaitStep,
  type StepMisfit,
} from "./graph";
import type { StepRunResult } from "./run-view";
import { ActionRunResult, WaitRunResult } from "./runs";
import {
  createSchedule,
  DAY_LABELS,
  formatNextScheduleTime,
  formatScheduleTime,
  FREQUENCY_LABELS,
  getTimeZoneLabels,
  SCHEDULE_TIMES,
} from "./schedule";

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

function NodeProblems(props: { problems: readonly string[] | undefined }) {
  const { problems } = props;
  if (!problems?.length) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1">
      {problems.map((problem) => (
        <ErrorMessage key={problem}>{problem}</ErrorMessage>
      ))}
    </div>
  );
}

/** A copy of the step, right after it: the right-click menu's, by a press. */
function DuplicateButton(props: { onDuplicate: () => void }) {
  return (
    <Button variant="secondary" onClick={props.onDuplicate}>
      <ButtonIcon>
        <CopyIcon />
      </ButtonIcon>
      Duplicate
    </Button>
  );
}

function PanelSection(props: {
  title: string;
  /** For a control the title names, by `aria-labelledby`. */
  titleId?: string;
  /** A small control beside the title, such as the conditions' match. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      {/* As tall as a small control, so one appearing moves nothing. */}
      <div className="flex h-7 items-center justify-between gap-3">
        <h3 id={props.titleId} className="text-sm font-medium">
          {props.title}
        </h3>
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

const SCHEDULE_TIME_LABELS = Object.fromEntries(
  SCHEDULE_TIMES.map((time) => [time, formatScheduleTime(time)]),
);

function ScheduleSelect(props: {
  control: Control<AutomationSchedule>;
  name: keyof AutomationSchedule;
  label: string;
  items: Record<string, string>;
  className?: string;
}) {
  const { control, name, label, items, className } = props;
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <SelectField control={control} name={name} id={id} items={items}>
        <SelectButton className="w-full">
          <SelectValue />
        </SelectButton>
        <ListBox>
          {Object.entries(items).map(([value, itemLabel]) => (
            <ListBoxItem key={value} value={value}>
              {itemLabel}
            </ListBoxItem>
          ))}
        </ListBox>
      </SelectField>
    </div>
  );
}

function ScheduleSection(props: {
  schedule: AutomationSchedule;
  showErrors: boolean;
  onChange: (schedule: AutomationSchedule) => void;
}) {
  const { schedule, showErrors, onChange } = props;
  const form = useForm({
    resolver: zodResolver(AutomationScheduleSchema),
    defaultValues: schedule,
    mode: "onChange",
  });
  useSyncForm(form, onChange, showErrors);
  const values = form.watch();
  const nextRun = AutomationScheduleSchema.safeParse(values);
  return (
    <PanelSection title="Schedule">
      <div className="grid grid-cols-2 gap-3">
        <ScheduleSelect
          control={form.control}
          name="frequency"
          label="Repeats"
          items={FREQUENCY_LABELS}
          className={values.frequency === "weekly" ? undefined : "col-span-2"}
        />
        {values.frequency === "weekly" && (
          <ScheduleSelect
            control={form.control}
            name="day"
            label="On"
            items={DAY_LABELS}
          />
        )}
        <ScheduleSelect
          control={form.control}
          name="time"
          label="At"
          items={SCHEDULE_TIME_LABELS}
        />
        <ScheduleSelect
          control={form.control}
          name="timeZone"
          label="Time zone"
          items={getTimeZoneLabels()}
        />
      </div>
      {nextRun.success && (
        <p className="text-low text-xs">
          Next run{" "}
          <span data-visual-test="transparent">
            {formatNextScheduleTime(nextRun.data)}
          </span>
        </p>
      )}
    </PanelSection>
  );
}

function EventTriggerSections(props: {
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
      <PanelSection title="Events">
        <CheckboxGroupField
          control={eventsForm.control}
          name="events"
          aria-label="Events"
          className="text-sm"
        >
          {BUILD_AUTOMATION_EVENTS.map((event) => (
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

function getStepLabel(step: EditorStep) {
  switch (step.type) {
    case "action":
      return getActionDefinition(step.action.type).label;
    case "branch":
      return "Paths";
    case "delay":
      return "Delay";
    case "waitForReview":
      return "Wait for review";
    default:
      assertNever(step);
  }
}

/** The steps the trigger's events no longer run, as soon as they change. */
function MisfitStepsCallout(props: { misfits: readonly StepMisfit[] }) {
  const { misfits } = props;
  if (misfits.length === 0) {
    return null;
  }
  const [event, ...otherEvents] = new Set(
    misfits.map((misfit) => misfit.event),
  );
  const place =
    event && otherEvents.length === 0
      ? formatEventPlace(event)
      : "all of these events";
  const labels = new Set(misfits.map((misfit) => getStepLabel(misfit.step)));
  return (
    <Callout>
      {misfits.length === 1
        ? "1 step doesn't"
        : `${misfits.length} steps don't`}{" "}
      run on {place}: {[...labels].join(", ")}.
    </Callout>
  );
}

export function TriggerPanel(props: {
  trigger: Trigger;
  projectBuildNames: string[];
  /** The steps the trigger's events can't run. */
  misfitSteps: readonly StepMisfit[];
  showErrors: boolean;
  /** What stops saving that no field of the panel shows, once a save failed. */
  problems?: readonly string[];
  onChange: (changes: Partial<Trigger>) => void;
}) {
  const {
    trigger,
    projectBuildNames,
    misfitSteps,
    showErrors,
    problems,
    onChange,
  } = props;
  const runsId = useId();
  const { schedule } = trigger;
  return (
    <>
      <NodePanelHeader icon={<ZapIcon />} title="Trigger">
        {schedule
          ? "Starts the rule on a schedule, with a summary of the project's activity since its previous run. A period without activity sends nothing."
          : "Starts the rule when one of these events happens."}
      </NodePanelHeader>
      <NodeProblems problems={problems} />
      <PanelSection title="Runs" titleId={runsId}>
        <RadioOptionGroup
          aria-labelledby={runsId}
          value={schedule ? "schedule" : "events"}
          onValueChange={(value) =>
            onChange(
              value === "schedule"
                ? {
                    events: [AutomationEvents.Schedule],
                    schedule: createSchedule(),
                    // No condition runs on a schedule, which has no build.
                    when: { match: "all", conditions: [] },
                  }
                : {
                    events: [AutomationEvents.BuildCompleted],
                    schedule: undefined,
                  },
            )
          }
        >
          {/* The events' checkboxes below say which. */}
          <RadioOption value="events" label="When an event happens" />
          <RadioOption
            value="schedule"
            label="On a schedule"
            description="Every day, weekday or week, with the project's activity."
          />
        </RadioOptionGroup>
      </PanelSection>
      {schedule ? (
        <ScheduleSection
          schedule={schedule}
          showErrors={showErrors}
          onChange={(next) => onChange({ schedule: next })}
        />
      ) : (
        <EventTriggerSections
          trigger={trigger}
          projectBuildNames={projectBuildNames}
          showErrors={showErrors}
          onChange={onChange}
        />
      )}
      <MisfitStepsCallout misfits={misfitSteps} />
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
  label: string;
  disabled: boolean;
  /** The id of what the button's hint says, under the buttons. */
  hintId: string | undefined;
  onTest: TestAction;
}) {
  const { form, event, label, disabled, hintId, onTest } = props;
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

  return (
    <Button
      variant="secondary"
      disabled={disabled}
      pending={status === "sending"}
      aria-describedby={hintId}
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
      {label}
    </Button>
  );
}

export function ActionPanel(props: {
  action: EditorAction;
  event: string | undefined;
  showErrors: boolean;
  onChange: (action: EditorAction) => void;
  onTest: TestAction;
  onDuplicate: () => void;
  onRemove: () => void;
  /** What the action did in the run shown on the canvas. */
  run?: StepRunResult | null;
  /** What stops saving that no field of the panel shows, once a save failed. */
  problems?: readonly string[];
}) {
  const {
    action,
    event,
    showErrors,
    onChange,
    onTest,
    onDuplicate,
    onRemove,
    run,
    problems,
  } = props;
  const definition = getActionDefinition(action.type);
  const form = useForm({
    resolver: zodResolver(ActionFormSchema),
    defaultValues: { action },
    mode: "onChange",
  });
  useSyncForm(form, (values) => onChange(values.action), showErrors);
  const test = useActionTest(form.watch("action"));
  const testHintId = useId();
  const testBlockedReason =
    test &&
    (test.blockedReason ??
      (event ? null : "Select an event in the trigger to send a test."));
  const testHint = testBlockedReason ?? test?.hint;

  return (
    <>
      <NodePanelHeader icon={<definition.icon />} title={definition.label} />
      <NodeProblems problems={problems} />
      {run && <ActionRunResult result={run} />}
      <ActionFields
        form={form}
        isScheduled={event === AutomationEvents.Schedule}
      />
      {test && (
        <div>
          <TestActionButton
            form={form}
            event={event}
            label={test.label}
            disabled={Boolean(testBlockedReason)}
            hintId={testHint ? testHintId : undefined}
            onTest={onTest}
          />
          {testHint && <FieldHint id={testHintId}>{testHint}</FieldHint>}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <DuplicateButton onDuplicate={onDuplicate} />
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
    </>
  );
}

export function BranchPanel(props: {
  branch: EditorBranchStep;
  onSelect: (id: string) => void;
  onAddPath: () => void;
  onRemove: () => void;
  /** What stops saving that no field of the panel shows, once a save failed. */
  problems?: readonly string[];
}) {
  const { branch, onSelect, onAddPath, onRemove, problems } = props;
  const isFull = branch.paths.length >= MAX_AUTOMATION_BRANCH_PATHS;
  return (
    <>
      <NodePanelHeader icon={<SplitIcon />} title="Paths">
        Runs the first path whose conditions match. Otherwise runs when none
        does.
      </NodePanelHeader>
      <NodeProblems problems={problems} />
      <PanelSection title="Tested in order">
        <ol className="flex flex-col gap-1">
          {branch.paths.map((path, index) => (
            <li key={path.id} className="flex">
              <Button
                variant="secondary"
                className="min-w-0 flex-1 justify-start"
                onClick={() => onSelect(path.id)}
              >
                <span className="truncate">
                  {index + 1}. {getPathName(path)}
                </span>
              </Button>
            </li>
          ))}
          {/* Not a node of its own: it has no conditions to edit. */}
          <li className="text-low rounded-full border border-dashed px-3 py-1.5 text-sm">
            Otherwise
          </li>
        </ol>
      </PanelSection>
      <div className="flex flex-wrap gap-2">
        <Tooltip
          content={isFull ? `Up to ${MAX_AUTOMATION_BRANCH_PATHS} paths` : null}
        >
          <Button variant="secondary" disabled={isFull} onClick={onAddPath}>
            Add path
          </Button>
        </Tooltip>
        <Button variant="secondary" onClick={onRemove}>
          <ButtonIcon>
            <Trash2Icon />
          </ButtonIcon>
          Remove paths and their steps
        </Button>
      </div>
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
  onChange: (changes: Partial<Pick<EditorPath, "name" | "when">>) => void;
  onRemove: () => void;
  /** What stops saving that no field of the panel shows, once a save failed. */
  problems?: readonly string[];
}) {
  const {
    path,
    canRemove,
    projectBuildNames,
    events,
    showErrors,
    onChange,
    onRemove,
    problems,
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
      <NodeProblems problems={problems} />
      <FormTextInput
        control={nameForm.control}
        {...nameForm.register("name")}
        label="Name"
        placeholder="Release branches"
      />
      <ConditionGroupSection
        title="Only when"
        schema={AutomationBranchPathConditionGroupInputSchema}
        when={path.when}
        projectBuildNames={projectBuildNames}
        events={events}
        showErrors={showErrors}
        onChange={(when) => onChange({ when })}
      />
      <div>
        <Tooltip content={canRemove ? null : "The only path can't be removed"}>
          <Button variant="secondary" disabled={!canRemove} onClick={onRemove}>
            <ButtonIcon>
              <Trash2Icon />
            </ButtonIcon>
            Remove path and its steps
          </Button>
        </Tooltip>
      </div>
    </>
  );
}

// The graph's schema checks the minutes with the same messages; this one
// says them about the number typed, in whichever unit.
const DurationFormSchema = z
  .object({
    amount: z
      .number({ error: "Enter a number" })
      .int({ error: "Enter a whole number" })
      .min(1, { error: "Must be 1 or more" }),
    unit: z.enum(DURATION_UNITS),
  })
  .refine((duration) => toMinutes(duration) <= MAX_AUTOMATION_WAIT_MINUTES, {
    error: `Must be ${formatWaitDuration(MAX_AUTOMATION_WAIT_MINUTES)} or less`,
    path: ["amount"],
  });

/**
 * A number of minutes, typed as a whole number of minutes, hours or days.
 * It opens in the largest unit dividing the minutes evenly.
 */
function DurationField(props: {
  label: string;
  hint?: ReactNode;
  minutes: number;
  showErrors: boolean;
  onChange: (minutes: number) => void;
}) {
  const { label, hint, minutes, showErrors, onChange } = props;
  const form = useForm({
    resolver: zodResolver(DurationFormSchema),
    defaultValues: toDuration(minutes),
    mode: "onChange",
  });
  useSyncForm(form, (duration) => onChange(toMinutes(duration)), showErrors);
  const { id, hintId, error, invalid } = useFormFieldState({
    control: form.control,
    name: "amount",
  });
  const amount = form.watch("amount");
  const unitNames = Object.fromEntries(
    DURATION_UNITS.map((unit) => [unit, getUnitName(unit, amount)]),
  );
  return (
    <div className="flex flex-col">
      <Label htmlFor={id} invalid={invalid}>
        {label}
      </Label>
      <div className="flex gap-2">
        <TextInput
          id={id}
          {...form.register("amount", { valueAsNumber: true })}
          type="number"
          min={1}
          step={1}
          autoComplete="off"
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={hint ? hintId : undefined}
          className="min-w-0 flex-1"
        />
        <SelectField
          control={form.control}
          name="unit"
          aria-label="Unit"
          items={unitNames}
          className="w-28 shrink-0"
        >
          <SelectButton className="w-full">
            <SelectValue />
          </SelectButton>
          <ListBox>
            {DURATION_UNITS.map((unit) => (
              <ListBoxItem key={unit} value={unit}>
                {unitNames[unit]}
              </ListBoxItem>
            ))}
          </ListBox>
        </SelectField>
      </div>
      {hint && <FieldHint id={hintId}>{hint}</FieldHint>}
      {error?.message && (
        <ErrorMessage className="mt-2">{error.message}</ErrorMessage>
      )}
    </div>
  );
}

const WAIT_PANELS = {
  delay: {
    icon: <ClockIcon />,
    title: "Delay",
    description: "Holds the run, then goes on with the steps below.",
    label: "Duration",
    hint: undefined,
    removeLabel: "Remove step",
  },
  waitForReview: {
    icon: <HourglassIcon />,
    title: "Wait for review",
    description:
      "Runs Approved or Rejected once the build is reviewed, or Timed out when no review comes in time.",
    label: "Timeout",
    hint: "Waits for an approval or a rejection: a comment doesn't end the wait. A newer build on the pull request cancels it.",
    removeLabel: "Remove wait for review and its steps",
  },
} satisfies Record<EditorWaitStep["type"], unknown>;

export function WaitPanel(props: {
  step: EditorWaitStep;
  showErrors: boolean;
  onChange: (minutes: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** The run shown on the canvas, when it waits here or was cancelled here. */
  waitRun?: Omit<ComponentProps<typeof WaitRunResult>, "kind"> | null;
  /** What stops saving that no field of the panel shows, once a save failed. */
  problems?: readonly string[];
}) {
  const {
    step,
    showErrors,
    onChange,
    onDuplicate,
    onRemove,
    waitRun,
    problems,
  } = props;
  const panel = WAIT_PANELS[step.type];
  return (
    <>
      <NodePanelHeader icon={panel.icon} title={panel.title}>
        {panel.description}
      </NodePanelHeader>
      <NodeProblems problems={problems} />
      {waitRun && <WaitRunResult {...waitRun} kind={step.type} />}
      <DurationField
        label={panel.label}
        hint={panel.hint}
        minutes={getWaitMinutes(step)}
        showErrors={showErrors}
        onChange={onChange}
      />
      <div className="flex flex-wrap gap-2">
        {/* A Wait for review ends its path: a copy couldn't follow it. */}
        {!checkAutomationStepEndsPath(step) && (
          <DuplicateButton onDuplicate={onDuplicate} />
        )}
        <Button variant="secondary" onClick={onRemove}>
          <ButtonIcon>
            <Trash2Icon />
          </ButtonIcon>
          {panel.removeLabel}
        </Button>
      </div>
    </>
  );
}
