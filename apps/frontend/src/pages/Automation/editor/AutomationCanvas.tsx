import { createContext, Fragment, use, type ReactNode } from "react";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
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
import { getSurfaceClassName } from "@/ui/Panel";
import { Tooltip } from "@/ui/Tooltip";
import { getAutomationEventLabel } from "@/util/automation";

import { ACTIONS, getActionDefinition } from "./actions";
import {
  ROOT_LIST_ID,
  TRIGGER_ID,
  type EditorAction,
  type EditorBranchStep,
  type EditorGraph,
  type EditorStep,
  type StepKind,
  type StepSlot,
} from "./graph";

type CanvasState = {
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

const CanvasContext = createContext<CanvasState | null>(null);

function useCanvas() {
  const canvas = use(CanvasContext);
  invariant(canvas, "A canvas node was rendered outside the canvas");
  return canvas;
}

/**
 * A rule drawn as a tree: the trigger at the top, steps flowing down, and
 * branches splitting into side-by-side paths. The layout follows the graph:
 * nothing is dragged or positioned.
 */
export function AutomationCanvas(props: CanvasState & { graph: EditorGraph }) {
  const { graph, ...state } = props;
  return (
    <CanvasContext value={state}>
      <div className="overflow-auto">
        <div className="flex min-w-fit flex-col items-center px-6 py-8">
          <TriggerNode trigger={graph.trigger} />
          <StepList listId={ROOT_LIST_ID} steps={graph.steps} />
        </div>
      </div>
    </CanvasContext>
  );
}

/** A node or path that opens its panel, showing its problem until fixed. */
function NodeButton(props: {
  id: string;
  className: string;
  children: (problem: string | undefined) => ReactNode;
}) {
  const { id, className, children } = props;
  const { selectedId, problems, onSelect } = useCanvas();
  const problem = problems.get(id);
  return (
    <button
      type="button"
      aria-pressed={selectedId === id}
      onClick={() => onSelect(id)}
      className={clsx(
        "focus-ring hover:border-hover aria-pressed:border-primary-hover aria-pressed:ring-primary text-left aria-pressed:ring-1",
        problem && "border-danger",
        className,
      )}
    >
      {children(problem)}
    </button>
  );
}

function CanvasNode(props: {
  id: string;
  icon: ReactNode;
  eyebrow: string;
  title: string;
  detail: string;
}) {
  const { id, icon, eyebrow, title, detail } = props;
  return (
    <NodeButton id={id} className={clsx(getSurfaceClassName(), "w-56 p-3")}>
      {(problem) => (
        <>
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
        </>
      )}
    </NodeButton>
  );
}

function describeConditions(when: EditorGraph["trigger"]["when"]) {
  const count = when.conditions.length;
  if (count === 0) {
    return "Every build";
  }
  if (count === 1) {
    return "1 condition";
  }
  return when.match === "all"
    ? `All of ${count} conditions`
    : `Any of ${count} conditions`;
}

function TriggerNode(props: { trigger: EditorGraph["trigger"] }) {
  const { trigger } = props;
  return (
    <CanvasNode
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
  action: EditorAction,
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

function StepNode(props: { step: EditorStep }) {
  const { step } = props;
  const { channelNames } = useCanvas();
  switch (step.type) {
    case "action": {
      const definition = getActionDefinition(step.action.type);
      return (
        <CanvasNode
          id={step.id}
          icon={<definition.icon />}
          eyebrow="Action"
          title={definition.label}
          detail={describeAction(step.action, channelNames)}
        />
      );
    }
    case "branch":
      return <BranchNode step={step} />;
    default:
      assertNever(step);
  }
}

function Line(props: { className?: string }) {
  return <div className={clsx("w-px border-l", props.className)} />;
}

function AddStepMenu(props: { slot: StepSlot }) {
  const { slot } = props;
  const { onInsert } = useCanvas();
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
function Edge(props: { slot: StepSlot }) {
  const { readOnly } = useCanvas();
  if (readOnly) {
    return <Line className="h-8" />;
  }
  return (
    <div className="flex flex-col items-center">
      <Line className="h-3" />
      <AddStepMenu slot={props.slot} />
      <Line className="h-3" />
    </div>
  );
}

function StepList(props: { listId: string; steps: EditorStep[] }) {
  const { listId, steps } = props;
  const { readOnly } = useCanvas();
  return (
    <div className="flex flex-col items-center">
      {steps.map((step, index) => (
        <Fragment key={step.id}>
          <Edge slot={{ listId, index }} />
          <StepNode step={step} />
        </Fragment>
      ))}
      {/* Nothing follows a branch: its paths carry on instead. */}
      {steps.at(-1)?.type !== "branch" && !readOnly && (
        <div className="flex flex-col items-center">
          <Line className="h-3" />
          <AddStepMenu slot={{ listId, index: steps.length }} />
        </div>
      )}
    </div>
  );
}

const pillClassName =
  "bg-app flex max-w-48 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium";

function PathColumn(props: {
  isFirst: boolean;
  isLast: boolean;
  label: ReactNode;
  listId: string;
  steps: EditorStep[];
}) {
  const { isFirst, isLast, label, listId, steps } = props;
  return (
    <div className="relative flex flex-col items-center px-3">
      <div
        className={clsx(
          "absolute top-0 border-t",
          isFirst ? "left-1/2" : "left-0",
          isLast ? "right-1/2" : "right-0",
        )}
      />
      <Line className="h-4" />
      {label}
      <StepList listId={listId} steps={steps} />
    </div>
  );
}

function BranchNode(props: { step: EditorBranchStep }) {
  const { step } = props;
  return (
    <>
      <CanvasNode
        id={step.id}
        icon={<SplitIcon />}
        eyebrow="Branch"
        title="Branch"
        detail={`${step.paths.length + 1} paths`}
      />
      <Line className="h-4" />
      <div className="flex items-start">
        {/* A branch has a path and Otherwise: at least two columns. */}
        {step.paths.map((path, index) => (
          <PathColumn
            key={path.id}
            isFirst={index === 0}
            isLast={false}
            listId={path.id}
            steps={path.steps}
            label={
              <NodeButton id={path.id} className={pillClassName}>
                {(problem) => (
                  <span
                    title={problem}
                    className={clsx(
                      "flex min-w-0 items-center gap-1.5",
                      problem && "text-danger-low",
                    )}
                  >
                    {problem && (
                      <CircleAlertIcon className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {path.name || "Unnamed path"}
                    </span>
                  </span>
                )}
              </NodeButton>
            }
          />
        ))}
        <PathColumn
          isFirst={false}
          isLast
          listId={step.otherwise.id}
          steps={step.otherwise.steps}
          label={
            <div className={clsx(pillClassName, "text-low border-dashed")}>
              Otherwise
            </div>
          }
        />
      </div>
    </>
  );
}
