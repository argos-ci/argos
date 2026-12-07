import { Fragment, type ReactNode } from "react";
import { assertNever } from "@argos/util/assertNever";
import { clsx } from "clsx";
import { CircleAlertIcon, PlusIcon, SplitIcon, ZapIcon } from "lucide-react";

import { Button } from "@/ui/Button";
import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";
import { Tooltip } from "@/ui/Tooltip";
import {
  getAutomationEventLabel,
  type AutomationAction,
} from "@/util/automation";

import { ACTIONS, getActionDefinition } from "./actions";
import {
  ROOT_LIST_ID,
  TRIGGER_ID,
  type EditorBranchStep,
  type EditorGraph,
  type EditorStep,
  type StepKind,
  type StepSlot,
} from "./graph";

type CanvasProps = {
  graph: EditorGraph;
  /** The trigger, step or path whose panel is open. */
  selectedId: string | null;
  /** The first problem of each node, by node id. */
  problems: Map<string, string>;
  /** The name of each Teams and Discord channel, by webhook id. */
  channelNames: Record<string, string>;
  /** Hides the buttons adding steps. */
  readOnly?: boolean;
  onSelect: (id: string) => void;
  onInsert: (slot: StepSlot, kind: StepKind) => void;
};

/**
 * A rule drawn as a tree: the trigger at the top, steps flowing down, and
 * branches splitting into side-by-side paths. The layout follows the graph:
 * nothing is dragged or positioned.
 */
export function AutomationCanvas(props: CanvasProps) {
  return (
    <div className="overflow-auto">
      <div className="flex min-w-fit flex-col items-center px-6 py-8">
        <TriggerNode {...props} />
        <StepList {...props} listId={ROOT_LIST_ID} steps={props.graph.steps} />
      </div>
    </div>
  );
}

function CanvasNode(props: {
  id: string;
  icon: ReactNode;
  eyebrow: string;
  title: string;
  detail: string;
  selectedId: string | null;
  problems: Map<string, string>;
  onSelect: (id: string) => void;
}) {
  const { id, icon, eyebrow, title, detail, selectedId, problems, onSelect } =
    props;
  const problem = problems.get(id);
  return (
    <button
      type="button"
      aria-pressed={selectedId === id}
      onClick={() => onSelect(id)}
      className={clsx(
        "bg-app focus-ring hover:border-hover aria-pressed:border-primary-hover aria-pressed:ring-primary w-56 rounded-lg border p-3 text-left shadow-xs aria-pressed:ring-1",
        problem && "border-danger",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="bg-subtle flex size-8 shrink-0 items-center justify-center rounded-md border [&_svg]:size-4">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-low text-xs font-medium">{eyebrow}</div>
          <div className="truncate text-sm font-semibold">{title}</div>
          <div className="text-low truncate text-sm">{detail}</div>
        </div>
      </div>
      {problem && (
        <div className="text-danger-low mt-2 flex items-center gap-1.5 text-xs">
          <span className="flex h-lh items-center">
            <CircleAlertIcon className="size-3.5" />
          </span>
          {problem}
        </div>
      )}
    </button>
  );
}

function describeConditions(graph: EditorGraph["trigger"]["when"]) {
  const count = graph.conditions.length;
  if (count === 0) {
    return "Every build";
  }
  if (count === 1) {
    return "1 condition";
  }
  return graph.match === "all"
    ? `All of ${count} conditions`
    : `Any of ${count} conditions`;
}

function TriggerNode(props: CanvasProps) {
  const { trigger } = props.graph;
  return (
    <CanvasNode
      {...props}
      id={TRIGGER_ID}
      icon={<ZapIcon />}
      eyebrow="Trigger"
      title={
        trigger.events.length > 0
          ? trigger.events.map(getAutomationEventLabel).join(" or ")
          : "Choose an event"
      }
      detail={describeConditions(trigger.when)}
    />
  );
}

function describeAction(
  action: AutomationAction,
  channelNames: Record<string, string>,
) {
  switch (action.type) {
    case "sendSlackMessage":
      return action.payload.name || action.payload.slackId || "No channel yet";
    case "sendMsTeamsMessage":
    case "sendDiscordMessage": {
      if (!action.payload.webhookId) {
        return "No channel yet";
      }
      return channelNames[action.payload.webhookId] ?? "Deleted channel";
    }
    default:
      assertNever(action);
  }
}

function StepNode(props: CanvasProps & { step: EditorStep }) {
  const { step, channelNames } = props;
  switch (step.type) {
    case "action": {
      const definition = getActionDefinition(step.action.type);
      return (
        <CanvasNode
          {...props}
          id={step.id}
          icon={<definition.icon />}
          eyebrow="Action"
          title={definition.label}
          detail={describeAction(step.action, channelNames)}
        />
      );
    }
    case "branch":
      return <BranchNode {...props} step={step} />;
    default:
      assertNever(step);
  }
}

function Line(props: { className?: string }) {
  return <div className={clsx("w-px border-l", props.className)} />;
}

function AddStepMenu(props: {
  slot: StepSlot;
  onInsert: CanvasProps["onInsert"];
}) {
  const { slot, onInsert } = props;
  return (
    <MenuRoot>
      <Tooltip content="Add a step">
        <MenuTrigger>
          <Button
            variant="secondary"
            size="small"
            iconOnly
            aria-label="Add a step"
            className="rounded-full"
          >
            <PlusIcon />
          </Button>
        </MenuTrigger>
      </Tooltip>
      <Menu aria-label="Add a step" className="min-w-56">
        {ACTIONS.map((action) => (
          <MenuItem
            key={action.type}
            icon={<action.icon />}
            onAction={() => onInsert(slot, action.type)}
          >
            {action.label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          icon={<SplitIcon />}
          onAction={() => onInsert(slot, "branch")}
        >
          Branch
        </MenuItem>
      </Menu>
    </MenuRoot>
  );
}

/** The line into a step, with the button adding a step there. */
function Edge(props: CanvasProps & { slot: StepSlot }) {
  const { slot, readOnly, onInsert } = props;
  if (readOnly) {
    return <Line className="h-8" />;
  }
  return (
    <div className="flex flex-col items-center">
      <Line className="h-3" />
      <AddStepMenu slot={slot} onInsert={onInsert} />
      <Line className="h-3" />
    </div>
  );
}

function StepList(
  props: CanvasProps & { listId: string; steps: EditorStep[] },
) {
  const { listId, steps, readOnly, onInsert } = props;
  const last = steps.at(-1);
  return (
    <div className="flex flex-col items-center">
      {steps.map((step, index) => (
        <Fragment key={step.id}>
          <Edge {...props} slot={{ listId, index }} />
          <StepNode {...props} step={step} />
        </Fragment>
      ))}
      {/* Nothing follows a branch: its paths carry on instead. */}
      {last?.type !== "branch" && !readOnly && (
        <div className="flex flex-col items-center">
          <Line className="h-3" />
          <AddStepMenu
            slot={{ listId, index: steps.length }}
            onInsert={onInsert}
          />
        </div>
      )}
    </div>
  );
}

function PathColumn(
  props: CanvasProps & {
    position: "first" | "middle" | "last" | "only";
    label: ReactNode;
    listId: string;
    steps: EditorStep[];
  },
) {
  const { position, label } = props;
  return (
    <div className="relative flex flex-col items-center px-3">
      {position !== "only" && (
        <div
          className={clsx(
            "absolute top-0 border-t",
            position === "first" ? "left-1/2" : "left-0",
            position === "last" ? "right-1/2" : "right-0",
          )}
        />
      )}
      <Line className="h-4" />
      {label}
      <StepList {...props} />
    </div>
  );
}

function getPosition(index: number, count: number) {
  if (count === 1) {
    return "only";
  }
  if (index === 0) {
    return "first";
  }
  return index === count - 1 ? "last" : "middle";
}

function PathLabel(props: {
  id: string;
  name: string;
  selectedId: string | null;
  problems: Map<string, string>;
  onSelect: (id: string) => void;
}) {
  const { id, name, selectedId, problems, onSelect } = props;
  const problem = problems.get(id);
  return (
    <button
      type="button"
      aria-pressed={selectedId === id}
      onClick={() => onSelect(id)}
      title={problem}
      className={clsx(
        "bg-app focus-ring hover:border-hover aria-pressed:border-primary-hover aria-pressed:ring-primary flex max-w-48 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium aria-pressed:ring-1",
        problem && "border-danger text-danger-low",
      )}
    >
      {problem && <CircleAlertIcon className="size-3.5 shrink-0" />}
      <span className="truncate">{name || "Unnamed path"}</span>
    </button>
  );
}

function BranchNode(props: CanvasProps & { step: EditorBranchStep }) {
  const { step } = props;
  const count = step.paths.length + 1;
  return (
    <>
      <CanvasNode
        {...props}
        id={step.id}
        icon={<SplitIcon />}
        eyebrow="Branch"
        title="Branch"
        detail={`${count} paths`}
      />
      <Line className="h-4" />
      <div className="flex items-start">
        {step.paths.map((path, index) => (
          <PathColumn
            key={path.id}
            {...props}
            position={getPosition(index, count)}
            listId={path.id}
            steps={path.steps}
            label={<PathLabel {...props} id={path.id} name={path.name} />}
          />
        ))}
        <PathColumn
          {...props}
          position={getPosition(count - 1, count)}
          listId={step.otherwise.id}
          steps={step.otherwise.steps}
          label={
            <div className="text-low bg-app rounded-full border border-dashed px-3 py-1 text-xs font-medium">
              Otherwise
            </div>
          }
        />
      </div>
    </>
  );
}
