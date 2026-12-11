import {
  createContext,
  memo,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  AutomationEvents,
  type AutomationEvent,
} from "@argos/schemas/automation-event";
import {
  AUTOMATION_REVIEW_OUTCOMES,
  checkAutomationStepEndsPath,
  getAutomationStepPaths,
  MAX_AUTOMATION_BRANCH_DEPTH,
  MAX_AUTOMATION_BRANCH_PATHS,
  MAX_AUTOMATION_STEPS,
  type AutomationReviewOutcome,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";
import {
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  CircleAlertIcon,
  CalendarClockIcon,
  ClockIcon,
  CopyIcon,
  HourglassIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SplitIcon,
  TimerOffIcon,
  Trash2Icon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useIsPresent,
} from "motion/react";

import { AutomationRunStatus, ReviewState } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
  SubMenu,
  SubMenuContent,
} from "@/ui/menu-kit";
import { getSurfaceClassName } from "@/ui/Panel";
import { Tooltip } from "@/ui/Tooltip";
import { useEventCallback } from "@/ui/useEventCallback";
import { getAutomationEventLabel } from "@/util/automation";
import { buildReviewDescriptors } from "@/util/build-review";
import { getScrollBehavior } from "@/util/motion";

import { describeCondition } from "../ConditionFields";
import {
  ACTIONS,
  formatChannelName,
  getActionDefinition,
  getActionNodeLabel,
} from "./actions";
import { formatWaitDuration } from "./duration";
import {
  countSteps,
  findNode,
  findStepSlot,
  getBranchPathNames,
  getListDepths,
  getPathMoveBlocker,
  getPathName,
  getStepMisfit,
  getStepMoveBlocker,
  ROOT_LIST_ID,
  TRIGGER_ID,
  type EditorAction,
  type TargetNames,
  type EditorBranchStep,
  type EditorGraph,
  type EditorNode,
  type EditorPath,
  type EditorReviewWaitStep,
  type EditorStep,
  type MoveOffset,
  type StepKind,
  type StepSlot,
} from "./graph";
import { getStepWaitRun, type EditorRunWait, type RunView } from "./run-view";
import { ActionRunStatusIcon, RunStatusIcon, WaitRunTime } from "./runs";
import { describeSchedule } from "./schedule";

/**
 * A quick fade and a slightly longer glide, the timing the comment threads
 * animate with, so the app moves alike everywhere.
 */
const TRANSITION = {
  duration: 0.25,
  ease: [0.4, 0, 0.2, 1],
  opacity: { duration: 0.15 },
} as const;

/** An added item fades in once its neighbours have mostly made room. */
const ENTER_TRANSITION = {
  ...TRANSITION,
  opacity: { duration: 0.15, delay: 0.1 },
} as const;

/** Conditions shown on a node before "Show more". */
const VISIBLE_CONDITIONS = 2;

type CanvasProps = {
  graph: EditorGraph;
  /** The trigger, step or path whose panel is open. */
  selectedId: string | null;
  /** The first problem of each node, by node id. */
  problems: ReadonlyMap<string, string>;
  targetNames: TargetNames;
  /**
   * A run laid over the graph: what it did not go through fades, and each
   * action it ran shows how it went.
   */
  run: RunView | null;
  onSelect: (id: string) => void;
  onInsert: (slot: StepSlot, kind: StepKind) => void;
  /** Insert a copy of an action right after it. */
  onDuplicate: (stepId: string) => void;
  /** Remove a step or a path, with every step under it. */
  onRemove: (id: string) => void;
  onAddPath: (branchId: string) => void;
  /** Move a step up or down its path, or a path left or right. */
  onMove: (id: string, offset: MoveOffset) => void;
};

type CanvasContextValue = CanvasProps & {
  /** Set once the canvas first rendered: what it drew then does not fade in. */
  hasMounted: RefObject<boolean>;
  /** How deep each list of steps is, by list id. */
  listDepths: ReadonlyMap<string, number>;
  stepCount: number;
  /** Changes whenever items may move: see `getLayoutKey`. */
  layoutKey: string;
  /** The nodes showing all of their conditions. */
  expandedIds: ReadonlySet<string>;
  toggleExpanded: (id: string) => void;
  openMenu: (id: string, anchor: MenuAnchor, align: MenuAlign) => void;
  /** The node whose menu is open. */
  menuNodeId: string | null;
};

const CanvasContext = createContext<CanvasContextValue | null>(null);

function useCanvas() {
  const canvas = use(CanvasContext);
  invariant(canvas, "A canvas node was rendered outside the canvas");
  return canvas;
}

/**
 * What moves items on the canvas: the steps and paths, the lines that wrap
 * (conditions, a path's problem) or come and go (a node's problem, the
 * trigger's line under its title). A field the canvas doesn't draw, or draws
 * cut to one line such as a channel or a path's name, moves nothing, so
 * typing in it measures no node.
 */
function getLayoutKey(
  graph: EditorGraph,
  expandedIds: ReadonlySet<string>,
  problems: ReadonlyMap<string, string>,
) {
  function describeGroup(when: ConditionGroup) {
    return [
      when.match,
      when.conditions.map((condition) =>
        Object.values(describeCondition(condition)),
      ),
    ];
  }
  function describeSteps(steps: EditorStep[]): unknown[] {
    return steps.map((step) => [
      step.id,
      step.type,
      step.type === "branch"
        ? step.paths.map((path) => [path.id, describeGroup(path.when)])
        : [],
      getAutomationStepPaths(step).map(({ path }) => [
        path.id,
        describeSteps(path.steps),
      ]),
    ]);
  }
  const { trigger } = graph;
  return JSON.stringify([
    trigger.events,
    Boolean(trigger.schedule),
    describeGroup(trigger.when),
    describeSteps(graph.steps),
    [...expandedIds],
    [...problems],
  ]);
}

/**
 * A rule drawn as a tree: the trigger at the top, steps flowing down, and
 * branches splitting into side-by-side paths. The layout follows the graph:
 * nothing is dragged or positioned.
 */
export const AutomationCanvas = memo(function AutomationCanvas(
  props: CanvasProps,
) {
  const {
    graph,
    selectedId,
    problems,
    targetNames,
    run,
    onSelect,
    onInsert,
    onDuplicate,
    onRemove,
    onAddPath,
    onMove,
  } = props;
  const hasMounted = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const revealedId = useRef(selectedId);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const layoutKey = useMemo(
    () => getLayoutKey(graph, expandedIds, problems),
    [graph, expandedIds, problems],
  );
  const listDepths = useMemo(() => getListDepths(graph), [graph]);
  const stepCount = useMemo(() => countSteps(graph), [graph]);
  const [menuTarget, setMenuTarget] = useState<NodeMenuTarget | null>(null);
  // Apart from the target, which the menu keeps showing while it fades out.
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  useLayoutEffect(() => {
    hasMounted.current = true;
    invariant(scrollRef.current, "The canvas mounted without its scroller");
    // The tree is centered: wider than the canvas, it opens on the trigger
    // rather than on its leftmost path.
    const scroller = scrollRef.current;
    scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
  }, []);

  // A step added below the fold, or the first problem found on save, is
  // selected out of sight: bring it into view.
  useEffect(() => {
    if (!selectedId || revealedId.current === selectedId) {
      return;
    }
    revealedId.current = selectedId;
    invariant(scrollRef.current, "The canvas was revealed before it mounted");
    const node = scrollRef.current.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(selectedId)}"]`,
    );
    invariant(node, "The selected node is not drawn on the canvas");
    node.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: getScrollBehavior(),
    });
    // Removing a step from its panel removes the focused button with it.
    if (document.activeElement === document.body) {
      node.focus({ preventScroll: true });
    }
  }, [selectedId]);

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((ids) =>
      ids.has(id) ? ids.difference(new Set([id])) : ids.union(new Set([id])),
    );
  }, []);

  const openMenu = useEventCallback(
    (id: string, anchor: MenuAnchor, align: MenuAlign) => {
      const node = findNode(graph, id);
      invariant(node, "A menu was opened on a node missing from the graph");
      onSelect(id);
      setMenuTarget({
        id,
        node,
        slot: node.kind === "step" ? findStepSlot(graph, id) : null,
        anchor,
        align,
      });
      setIsMenuOpen(true);
    },
  );
  const menuNodeId = isMenuOpen && menuTarget ? menuTarget.id : null;

  const canvas = useMemo(
    (): CanvasContextValue => ({
      graph,
      selectedId,
      problems,
      targetNames,
      run,
      onSelect,
      onInsert,
      onDuplicate,
      onRemove,
      onAddPath,
      onMove,
      hasMounted,
      listDepths,
      stepCount,
      layoutKey,
      expandedIds,
      toggleExpanded,
      openMenu,
      menuNodeId,
    }),
    [
      graph,
      selectedId,
      problems,
      targetNames,
      run,
      onSelect,
      onInsert,
      onDuplicate,
      onRemove,
      onAddPath,
      onMove,
      listDepths,
      stepCount,
      layoutKey,
      expandedIds,
      toggleExpanded,
      openMenu,
      menuNodeId,
    ],
  );

  return (
    <CanvasContext value={canvas}>
      <MotionConfig reducedMotion="user" transition={TRANSITION}>
        <motion.div
          ref={scrollRef}
          layoutScroll
          className="size-full overflow-auto select-none"
        >
          <div className="flex min-h-full min-w-fit flex-col items-center px-6 py-8">
            <TriggerNode trigger={graph.trigger} />
            <StepList listId={ROOT_LIST_ID} steps={graph.steps} />
          </div>
        </motion.div>
      </MotionConfig>
      <NodeMenu
        target={menuTarget}
        open={isMenuOpen}
        onOpenChange={setIsMenuOpen}
      />
    </CanvasContext>
  );
});

/**
 * Anything drawn on the canvas. When the graph changes, it glides from where
 * it was to its new place, fades in when the change added it, and fades out
 * when the change removed it.
 *
 * No `layoutId`: steps moved into a new branch path are drawn again there,
 * and a shared id would crossfade the leaving copy with the new one, leaving
 * a ghost where the step was.
 */
function CanvasItem(props: {
  /** `true` also animates its size, for the lines joining branch paths. */
  layout?: true | "position";
  className?: string;
  children?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const { layout = "position", className, children, ref } = props;
  const { layoutKey, hasMounted } = useCanvas();
  const [isNew] = useState(() => hasMounted.current);
  // A removed item stays while it fades out: pressing it then would select
  // or open the menu of a node the graph no longer has.
  const isPresent = useIsPresent();
  return (
    <motion.div
      ref={ref}
      inert={!isPresent}
      layout={layout}
      // Measure only when items may move: a panel opening or a field
      // turning red moves nothing.
      layoutDependency={layoutKey}
      initial={isNew ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: isNew ? ENTER_TRANSITION : undefined }}
      exit={{ opacity: 0 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * A trigger, step or path: pressing it opens its panel, right-clicking it or
 * pressing its "⋯" its menu. The button is stretched over the card rather
 * than wrapping it, so the card can hold buttons of its own, such as "Show 2
 * more".
 */
function NodeShell(props: {
  id: string;
  label: string;
  /** The ids of the lines saying more about the node, such as its problem. */
  describedBy: (string | null)[];
  className: string;
  children: ReactNode;
}) {
  const { id, label, describedBy, className, children } = props;
  const { selectedId, problems, onSelect, openMenu, menuNodeId } = useCanvas();
  const problem = problems.get(id);
  const isSelected = selectedId === id;
  const descriptionIds = describedBy.filter((lineId) => lineId !== null);
  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu(id, getMenuAnchor(event), "start");
      }}
      className={clsx(
        "group/node relative transition-[border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
        isSelected
          ? "border-primary-hover ring-primary ring-1"
          : problem
            ? "border-danger"
            : "hover:border-hover",
        className,
      )}
    >
      <button
        type="button"
        data-node-id={id}
        aria-pressed={isSelected}
        aria-label={label}
        aria-describedby={descriptionIds.join(" ") || undefined}
        onClick={() => onSelect(id)}
        className="focus-ring absolute inset-0 rounded-[inherit]"
      />
      {/* Clicks go through to the button, except on the card's own buttons. */}
      <div className="pointer-events-none relative">{children}</div>
      <Button
        variant="ghost"
        size="small"
        iconOnly
        aria-label={`Options for ${label}`}
        aria-haspopup="menu"
        aria-expanded={menuNodeId === id}
        onClick={(event) => openMenu(id, event.currentTarget, "end")}
        className={clsx(
          // Out of the way until the card is pointed at or reached by the
          // keyboard. A touch screen has no hover to reveal it by.
          "absolute top-1.5 right-1.5 transition-opacity duration-150 motion-reduce:transition-none",
          menuNodeId === id
            ? "opacity-100"
            : "opacity-0 group-hover/node:opacity-100 group-has-focus-visible/node:opacity-100 pointer-coarse:opacity-100",
        )}
      >
        <MoreHorizontalIcon />
      </Button>
    </div>
  );
}

/**
 * The title of a node, or a shorter one when it would be cut: the paths of a
 * branch are named when their names fit, and counted otherwise.
 */
function NodeTitle(props: {
  title: string;
  shortTitle?: string;
  fits: boolean;
  onFitsChange: (fits: boolean) => void;
}) {
  const { title, shortTitle, fits, onFitsChange: setFits } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!shortTitle) {
      return;
    }
    const box = boxRef.current;
    const measure = measureRef.current;
    invariant(box && measure, "A node title was measured before it mounted");
    const check = () => setFits(measure.offsetWidth <= box.clientWidth);
    check();
    // Measured in a fallback font until the app's has loaded.
    let isCurrent = true;
    void document.fonts.ready.then(() => {
      if (isCurrent) {
        check();
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [title, shortTitle, setFits]);
  return (
    <div ref={boxRef} className="relative truncate text-sm font-semibold">
      {shortTitle && (
        <span
          ref={measureRef}
          aria-hidden
          className="invisible absolute w-max whitespace-nowrap"
        >
          {title}
        </span>
      )}
      {fits || !shortTitle ? title : shortTitle}
    </div>
  );
}

function CanvasNode(props: {
  id: string;
  icon: ReactNode;
  eyebrow: string;
  title: string;
  /** Shown instead of the title when it doesn't fit. */
  shortTitle?: string;
  /** The detail beside the short title, such as what the title said. */
  shortDetail?: ReactNode;
  /** A line under the title, which a problem takes over. */
  detail?: ReactNode;
  /** Beside the eyebrow, unless a problem is there: how a run went. */
  status?: ReactNode;
  /** Under the header, across the card. */
  children?: ReactNode;
  /** The id of what the children say about the node, such as conditions. */
  childrenId?: string;
}) {
  const {
    id,
    icon,
    eyebrow,
    title,
    shortTitle,
    shortDetail,
    detail: fullDetail,
    status,
    children,
    childrenId,
  } = props;
  const { problems } = useCanvas();
  const problem = problems.get(id);
  const lineId = useId();
  const [titleFits, setTitleFits] = useState(true);
  const detail = titleFits ? fullDetail : (shortDetail ?? fullDetail);
  return (
    <NodeShell
      id={id}
      label={`${eyebrow}: ${title}`}
      describedBy={[problem || detail ? lineId : null, childrenId ?? null]}
      className={clsx(getSurfaceClassName(), "w-56 p-3")}
    >
      <div className="flex items-start gap-3">
        <div className="bg-subtle flex size-8 shrink-0 items-center justify-center rounded-md border [&_svg]:size-4">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          {/* Clear of the "⋯" button in the corner. */}
          <div className="text-low flex items-center justify-between gap-2 pr-6 text-xs font-medium">
            {eyebrow}
            {problem ? (
              <CircleAlertIcon className="text-danger-low size-3.5 shrink-0" />
            ) : (
              status
            )}
          </div>
          <NodeTitle
            title={title}
            shortTitle={shortTitle}
            fits={titleFits}
            onFitsChange={setTitleFits}
          />
          {/* The problem takes the detail's line, so the node keeps its
              height and the steps below stay put as problems come and go. */}
          {problem ? (
            <div
              id={lineId}
              className="text-danger-low truncate text-xs leading-5"
            >
              {problem}
            </div>
          ) : (
            detail && (
              <div id={lineId} className="text-low truncate text-sm">
                {detail}
              </div>
            )
          )}
        </div>
      </div>
      {children}
    </NodeShell>
  );
}

type ConditionGroup = EditorGraph["trigger"]["when"];

/**
 * The conditions of a trigger or a path, joined by how they match, the first
 * few only until "Show more".
 */
function ConditionSummary(props: {
  id: string;
  /** The id of the list, which describes the node. */
  listId: string;
  when: ConditionGroup;
}) {
  const { id, listId, when } = props;
  const { expandedIds, toggleExpanded } = useCanvas();
  const isExpanded = expandedIds.has(id);
  const { conditions } = when;
  const visible = isExpanded
    ? conditions
    : conditions.slice(0, VISIBLE_CONDITIONS);
  const hiddenCount = conditions.length - visible.length;
  return (
    <div className="flex flex-col items-start gap-0.5 text-xs">
      <ul id={listId} className="w-full">
        {visible.map((condition, index) => {
          const { subject, operator, value } = describeCondition(condition);
          return (
            // Conditions have no id, and only ever change in place here.
            <li key={index} className="leading-5 break-words">
              {index > 0 && (
                <span className="text-low font-medium">
                  {when.match === "all" ? "and " : "or "}
                </span>
              )}
              <span className="text-low">
                {subject} {operator}{" "}
              </span>
              <span className="font-medium">{value ?? "…"}</span>
            </li>
          );
        })}
      </ul>
      {conditions.length > VISIBLE_CONDITIONS && (
        <button
          type="button"
          onClick={() => toggleExpanded(id)}
          className="text-primary-low focus-ring pointer-events-auto rounded-sm font-medium hover:underline"
        >
          {isExpanded ? "Show less" : `Show ${hiddenCount} more`}
        </button>
      )}
    </div>
  );
}

/** What a trigger or a path without conditions runs on. */
function getEveryRunLabel(events: AutomationEvent[]) {
  return events.length > 0 &&
    events.every((event) => event === AutomationEvents.TestRegressed)
    ? "Every regression"
    : "Every build";
}

function TriggerNode(props: { trigger: EditorGraph["trigger"] }) {
  const { trigger } = props;
  const hasConditions = trigger.when.conditions.length > 0;
  const conditionsId = useId();
  if (trigger.schedule) {
    return (
      <CanvasItem>
        <CanvasNode
          id={TRIGGER_ID}
          icon={<CalendarClockIcon />}
          eyebrow="Trigger"
          title="Schedule"
          detail={describeSchedule(trigger.schedule)}
        />
      </CanvasItem>
    );
  }
  return (
    <CanvasItem>
      <CanvasNode
        id={TRIGGER_ID}
        icon={<ZapIcon />}
        eyebrow="Trigger"
        title={
          trigger.events.length > 1
            ? `${trigger.events.length} events`
            : trigger.events[0]
              ? getAutomationEventLabel(trigger.events[0])
              : "Choose an event"
        }
        detail={
          trigger.events.length > 1
            ? trigger.events.map(getAutomationEventLabel).join(", ")
            : hasConditions
              ? undefined
              : getEveryRunLabel(trigger.events)
        }
        childrenId={hasConditions ? conditionsId : undefined}
      >
        {hasConditions && (
          <div className="-mx-3 mt-3 border-t px-3 pt-2">
            <ConditionSummary
              id={TRIGGER_ID}
              listId={conditionsId}
              when={trigger.when}
            />
          </div>
        )}
      </CanvasNode>
    </CanvasItem>
  );
}

/** "Ada Lovelace +2", or null for nobody. */
function describeList(labels: string[]) {
  const [first, ...others] = labels;
  if (!first) {
    return null;
  }
  return others.length > 0 ? `${first} +${others.length}` : first;
}

function getMemberNames(userIds: string[], names: TargetNames) {
  return userIds.map((userId) => names.members[userId] ?? "Former member");
}

function describeAction(action: EditorAction, names: TargetNames) {
  switch (action.type) {
    case "sendSlackMessage":
      if (action.payload.name) {
        return formatChannelName(action.payload.name);
      }
      return action.payload.slackId || "No channel yet";
    case "sendMsTeamsMessage":
    case "sendDiscordMessage": {
      if (!action.payload.webhookId) {
        return "No channel yet";
      }
      const name = names.channels[action.payload.webhookId];
      return name ? formatChannelName(name) : "Deleted channel";
    }
    case "callWebhook": {
      if (!action.payload.webhookId) {
        return "No webhook yet";
      }
      if (!names.webhooks) {
        return "A webhook of the team";
      }
      return names.webhooks[action.payload.webhookId] ?? "Deleted webhook";
    }
    case "requestReview":
      return (
        describeList(getMemberNames(action.payload.userIds, names)) ??
        "No reviewer yet"
      );
    case "sendEmail":
      return (
        describeList([
          ...getMemberNames(action.payload.userIds, names),
          ...(action.payload.emails ?? []),
        ]) ?? "No recipient yet"
      );
    default:
      assertNever(action);
  }
}

function StepNode(props: { step: EditorStep }) {
  const { step } = props;
  const { targetNames, run } = useCanvas();
  switch (step.type) {
    case "action": {
      const definition = getActionDefinition(step.action.type);
      const actionRun = run?.actionRuns.get(step.id);
      return (
        <CanvasItem>
          <CanvasNode
            id={step.id}
            icon={<definition.icon />}
            eyebrow="Action"
            title={getActionNodeLabel(step.action.type)}
            detail={describeAction(step.action, targetNames)}
            status={
              actionRun && (
                <ActionRunStatusIcon
                  status={actionRun.status}
                  className="size-3.5"
                />
              )
            }
          />
        </CanvasItem>
      );
    }
    case "branch":
      return <BranchNode step={step} />;
    case "delay":
      return <DelayNode step={step} />;
    case "waitForReview":
      return <ReviewWaitNode step={step} />;
    default:
      assertNever(step);
  }
}

const WAIT_RUN_STATUSES = {
  waiting: AutomationRunStatus.Waiting,
  cancelled: AutomationRunStatus.Cancelled,
} satisfies Record<EditorRunWait["state"], AutomationRunStatus>;

/** On the step where the run shown waits, or was cancelled. */
function WaitRunStatusIcon(props: { stepId: string }) {
  const { run } = useCanvas();
  const waitRun = run && getStepWaitRun(run, props.stepId);
  if (!waitRun) {
    return null;
  }
  return (
    <RunStatusIcon
      status={WAIT_RUN_STATUSES[waitRun.wait.state]}
      className="size-3.5"
    />
  );
}

/** When the run shown goes on, if it waits at this step. */
function useWaitingUntil(stepId: string) {
  const { run } = useCanvas();
  const waitRun = run && getStepWaitRun(run, stepId);
  return waitRun?.wait.state === "waiting" ? waitRun.wait.until : null;
}

function DelayNode(props: { step: Extract<EditorStep, { type: "delay" }> }) {
  const { step } = props;
  const until = useWaitingUntil(step.id);
  return (
    <CanvasItem>
      <CanvasNode
        id={step.id}
        icon={<ClockIcon />}
        eyebrow="Wait"
        title="Delay"
        detail={
          until ? (
            <WaitRunTime until={until} kind="delay" place="node" />
          ) : (
            (formatWaitDuration(step.minutes) ?? "No duration yet")
          )
        }
        status={<WaitRunStatusIcon stepId={step.id} />}
      />
    </CanvasItem>
  );
}

function Line(props: { className?: string }) {
  return <div className={clsx("w-px border-l", props.className)} />;
}

/** Where a step would be added: what can go there depends on it. */
type AddStepPlace = {
  events: AutomationEvent[];
  /** How deep the list the step goes in is. */
  depth: number;
  stepCount: number;
};

/** Why a step can't be added there, or null when it can. */
function getAddStepBlocker(kind: StepKind, place: AddStepPlace) {
  if (place.stepCount >= MAX_AUTOMATION_STEPS) {
    return `An automation has ${MAX_AUTOMATION_STEPS} steps at most`;
  }
  const misfit = getStepMisfit(kind, place.events);
  if (misfit) {
    return misfit;
  }
  const hasPaths = kind === "branch" || kind === "waitForReview";
  if (hasPaths && place.depth >= MAX_AUTOMATION_BRANCH_DEPTH) {
    return `Paths can nest ${MAX_AUTOMATION_BRANCH_DEPTH} levels deep at most`;
  }
  return null;
}

/**
 * The menu rows adding a step, each disabled with the reason when it can't go
 * there. A function: menus read their rows by type.
 */
function renderAddStepItems(
  place: AddStepPlace,
  onAdd: (kind: StepKind) => void,
) {
  function renderItem(kind: StepKind, icon: ReactNode, label: string) {
    const blocker = getAddStepBlocker(kind, place);
    return (
      <MenuItem
        key={kind}
        icon={icon}
        disabled={blocker !== null}
        subtitle={blocker}
        onAction={() => onAdd(kind)}
      >
        {label}
      </MenuItem>
    );
  }
  return (
    <>
      {ACTIONS.map((action) =>
        renderItem(action.type, <action.icon />, action.label),
      )}
      <MenuSeparator />
      {renderItem("branch", <SplitIcon />, "Split into paths")}
      {renderItem("delay", <ClockIcon />, "Delay")}
      {renderItem("waitForReview", <HourglassIcon />, "Wait for review")}
    </>
  );
}

/** Where a step added in a list goes, for the menu adding it. */
function getAddStepPlace(
  canvas: Pick<CanvasContextValue, "graph" | "listDepths" | "stepCount">,
  listId: string,
): AddStepPlace {
  const depth = canvas.listDepths.get(listId);
  invariant(depth !== undefined, "A step was added to a list not in the graph");
  return {
    events: canvas.graph.trigger.events,
    depth,
    stepCount: canvas.stepCount,
  };
}

function AddStepMenu(props: { slot: StepSlot }) {
  const { slot } = props;
  const canvas = useCanvas();
  const place = getAddStepPlace(canvas, slot.listId);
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
        {renderAddStepItems(place, (kind) => canvas.onInsert(slot, kind))}
      </Menu>
    </MenuRoot>
  );
}

/** The line into a step, with the button adding a step there. */
function Edge(props: { slot: StepSlot }) {
  const { slot } = props;
  return (
    <CanvasItem className="flex flex-col items-center">
      <Line className="h-3" />
      <AddStepMenu slot={slot} />
      <Line className="h-3" />
    </CanvasItem>
  );
}

function StepList(props: { listId: string; steps: EditorStep[] }) {
  const { listId, steps } = props;
  const { run } = useCanvas();
  const last = steps.at(-1);
  return (
    // Positioned: a removed step is popped out of the flow while it fades,
    // so the steps below close the gap at once.
    <div className="relative flex flex-col items-center">
      <AnimatePresence mode="popLayout" propagate>
        {steps.map((step, index) => {
          const state = run?.nodeStates.get(step.id);
          return (
            <div
              key={step.id}
              className={clsx(
                "flex flex-col items-center transition-opacity duration-150",
                (state === "added" || state === "unreached") && "opacity-40",
              )}
            >
              <Edge slot={{ listId, index }} />
              <StepNode step={step} />
            </div>
          );
        })}
        {!(last && checkAutomationStepEndsPath(last)) && (
          <CanvasItem key="end" className="flex flex-col items-center">
            <Line className="h-3" />
            <AddStepMenu slot={{ listId, index: steps.length }} />
          </CanvasItem>
        )}
      </AnimatePresence>
    </div>
  );
}

function PathCard(props: { path: EditorPath }) {
  const { path } = props;
  const name = getPathName(path);
  const { graph, problems } = useCanvas();
  const problem = problems.get(path.id);
  const problemId = useId();
  const detailId = useId();
  return (
    <NodeShell
      id={path.id}
      label={`Path: ${name}`}
      describedBy={[problem ? problemId : null, detailId]}
      className="bg-app w-48 rounded-lg border px-3 py-2"
    >
      <div className="flex flex-col gap-0.5 text-xs">
        <div
          className={clsx(
            "flex items-center gap-1.5 pr-6 leading-5 font-semibold",
            problem && "text-danger-low",
          )}
        >
          {problem && <CircleAlertIcon className="size-3.5 shrink-0" />}
          <span className="truncate">{name}</span>
        </div>
        {problem && (
          <div id={problemId} className="text-danger-low">
            {problem}
          </div>
        )}
        {path.when.conditions.length > 0 ? (
          <ConditionSummary id={path.id} listId={detailId} when={path.when} />
        ) : (
          <div id={detailId} className="text-low leading-5">
            {getEveryRunLabel(graph.trigger.events)}
          </div>
        )}
      </div>
    </NodeShell>
  );
}

function PathColumn(props: {
  listId: string;
  isFirst: boolean;
  isLast: boolean;
  label: ReactNode;
  steps: EditorStep[];
  ref?: Ref<HTMLDivElement>;
}) {
  const { listId, isFirst, isLast, label, steps, ref } = props;
  const { run } = useCanvas();
  // The run shown took another path, or hasn't taken one yet.
  const state = run?.nodeStates.get(listId);
  const isSkipped = state === "skipped" || state === "unreached";
  return (
    <div
      ref={ref}
      className={clsx(
        "relative flex flex-col items-center px-3 transition-opacity duration-150",
        isSkipped && "opacity-40",
      )}
    >
      {/* Spans from this column's middle to its neighbours', joining the
          columns into one line under the branch. */}
      <CanvasItem
        layout
        className={clsx(
          "absolute top-0 border-t",
          isFirst ? "left-1/2" : "left-0",
          isLast ? "right-1/2" : "right-0",
        )}
      />
      <CanvasItem className="flex flex-col items-center">
        <Line className="h-4" />
        {label}
      </CanvasItem>
      <StepList listId={listId} steps={steps} />
    </div>
  );
}

/** Which path of a branch the run shown took, when it went through it. */
function getTakenPathName(step: EditorBranchStep, run: RunView) {
  const isTaken = (id: string) => run.nodeStates.get(id) === "visited";
  const path = step.paths.find((path) => isTaken(path.id));
  if (path) {
    return getPathName(path);
  }
  return isTaken(step.otherwise.id) ? "Otherwise" : null;
}

function BranchNode(props: { step: EditorBranchStep }) {
  const { step } = props;
  const { run } = useCanvas();
  const takenPathName = run ? getTakenPathName(step, run) : null;
  const pathNames = getBranchPathNames(step).join(", ");
  return (
    <>
      <CanvasItem className="flex flex-col items-center">
        <CanvasNode
          id={step.id}
          icon={<SplitIcon />}
          eyebrow="Paths"
          title={pathNames}
          shortTitle={`${step.paths.length + 1} paths`}
          detail={
            takenPathName ? `Went to ${takenPathName}` : "First match wins"
          }
          shortDetail={takenPathName ? `Went to ${takenPathName}` : pathNames}
        />
        <Line className="h-4" />
      </CanvasItem>
      <div className="relative flex items-start">
        {/* A path and Otherwise at least: two columns. */}
        <AnimatePresence mode="popLayout" propagate>
          {step.paths.map((path, index) => (
            <PathColumn
              key={path.id}
              listId={path.id}
              isFirst={index === 0}
              isLast={false}
              steps={path.steps}
              label={<PathCard path={path} />}
            />
          ))}
          <PathColumn
            key={step.otherwise.id}
            listId={step.otherwise.id}
            isFirst={false}
            isLast
            steps={step.otherwise.steps}
            label={
              <div className="bg-app text-low rounded-full border border-dashed px-3 py-1 text-xs font-medium">
                Otherwise
              </div>
            }
          />
        </AnimatePresence>
      </div>
    </>
  );
}

const REVIEW_OUTCOMES: Record<
  AutomationReviewOutcome,
  { label: string; icon: LucideIcon; textColor: string }
> = {
  approved: buildReviewDescriptors[ReviewState.Approved],
  rejected: buildReviewDescriptors[ReviewState.Rejected],
  timedOut: { label: "Timed out", icon: TimerOffIcon, textColor: "text-low" },
};

function ReviewOutcomeLabel(props: { outcome: AutomationReviewOutcome }) {
  const { label, icon: Icon, textColor } = REVIEW_OUTCOMES[props.outcome];
  return (
    <div className="bg-app flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium">
      <Icon aria-hidden className={clsx("size-3.5 shrink-0", textColor)} />
      {label}
    </div>
  );
}

/** A Wait for review, its paths fixed: one per outcome of the review. */
function ReviewWaitNode(props: { step: EditorReviewWaitStep }) {
  const { step } = props;
  const { run } = useCanvas();
  const takenOutcome = AUTOMATION_REVIEW_OUTCOMES.find(
    (outcome) => run?.nodeStates.get(step[outcome].id) === "visited",
  );
  const timeout = formatWaitDuration(step.timeoutMinutes);
  const until = useWaitingUntil(step.id);
  return (
    <>
      <CanvasItem className="flex flex-col items-center">
        <CanvasNode
          id={step.id}
          icon={<HourglassIcon />}
          eyebrow="Wait"
          title="Wait for review"
          status={<WaitRunStatusIcon stepId={step.id} />}
          detail={
            until ? (
              <WaitRunTime until={until} kind="waitForReview" place="node" />
            ) : takenOutcome ? (
              REVIEW_OUTCOMES[takenOutcome].label
            ) : timeout ? (
              `At most ${timeout}`
            ) : (
              "No timeout yet"
            )
          }
        />
        <Line className="h-4" />
      </CanvasItem>
      <div className="relative flex items-start">
        {AUTOMATION_REVIEW_OUTCOMES.map((outcome, index) => (
          <PathColumn
            key={step[outcome].id}
            listId={step[outcome].id}
            isFirst={index === 0}
            isLast={index === AUTOMATION_REVIEW_OUTCOMES.length - 1}
            steps={step[outcome].steps}
            label={<ReviewOutcomeLabel outcome={outcome} />}
          />
        ))}
      </div>
    </>
  );
}

type MenuAnchor = NonNullable<ComponentProps<typeof Menu>["anchor"]>;

type MenuAlign = ComponentProps<typeof Menu>["align"];

type NodeMenuTarget = {
  id: string;
  node: EditorNode;
  /** Where a step sits, so steps can be added around it. */
  slot: StepSlot | null;
  anchor: MenuAnchor;
  /** "start" at the pointer, "end" under the "⋯" button in the corner. */
  align: MenuAlign;
};

/**
 * Where a right-click menu opens: at the pointer, or under the node when the
 * keyboard opened it, with no pointer over the node. The point is kept
 * relative to the node, so the menu moves with it as the page or the canvas
 * scrolls.
 */
function getMenuAnchor(event: MouseEvent<HTMLElement>): MenuAnchor {
  const element = event.currentTarget;
  const rect = element.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    return element;
  }
  const offsetX = x - rect.left;
  const offsetY = y - rect.top;
  return {
    getBoundingClientRect: () => {
      const { left, top } = element.getBoundingClientRect();
      return DOMRect.fromRect({
        x: left + offsetX,
        y: top + offsetY,
        width: 0,
        height: 0,
      });
    },
    contextElement: element,
  };
}

/**
 * The right-click menu of the trigger, a step or a path.
 *
 * Built from what the node was when the menu opened: removing it leaves the
 * menu showing its rows while it fades out.
 */
function NodeMenu(props: {
  target: NodeMenuTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { target, open, onOpenChange } = props;
  const canvas = useCanvas();
  const { graph, onInsert, onDuplicate, onRemove, onAddPath, onMove } = canvas;

  function renderMove(
    id: string,
    label: string,
    icon: ReactNode,
    offset: MoveOffset,
    blocker: string | null,
  ) {
    return (
      <MenuItem
        icon={icon}
        disabled={blocker !== null}
        subtitle={blocker}
        onAction={() => onMove(id, offset)}
      >
        {label}
      </MenuItem>
    );
  }

  function renderStepMoves(stepId: string) {
    return (
      <>
        {renderMove(
          stepId,
          "Move up",
          <ArrowUpIcon />,
          -1,
          getStepMoveBlocker(graph, stepId, -1),
        )}
        {renderMove(
          stepId,
          "Move down",
          <ArrowDownIcon />,
          1,
          getStepMoveBlocker(graph, stepId, 1),
        )}
      </>
    );
  }

  function renderPathMoves(path: EditorPath, branch: EditorBranchStep) {
    return (
      <>
        {renderMove(
          path.id,
          "Move left",
          <ArrowLeftIcon />,
          -1,
          getPathMoveBlocker(branch, path.id, -1),
        )}
        {renderMove(
          path.id,
          "Move right",
          <ArrowRightIcon />,
          1,
          getPathMoveBlocker(branch, path.id, 1),
        )}
      </>
    );
  }

  function renderAddStep(label: string, icon: ReactNode, slot: StepSlot) {
    const place = getAddStepPlace(canvas, slot.listId);
    return (
      <SubMenu>
        <MenuItem icon={icon}>{label}</MenuItem>
        <SubMenuContent>
          {renderAddStepItems(place, (kind) => onInsert(slot, kind))}
        </SubMenuContent>
      </SubMenu>
    );
  }

  function renderAddPath(branch: EditorBranchStep) {
    const isFull = branch.paths.length >= MAX_AUTOMATION_BRANCH_PATHS;
    return (
      <MenuItem
        icon={<PlusIcon />}
        disabled={isFull}
        subtitle={
          isFull ? `Up to ${MAX_AUTOMATION_BRANCH_PATHS} paths` : undefined
        }
        onAction={() => onAddPath(branch.id)}
      >
        Add path
      </MenuItem>
    );
  }

  function renderStepItems(step: EditorStep, slot: StepSlot) {
    const addAbove = renderAddStep(
      "Add step above",
      <ArrowUpToLineIcon />,
      slot,
    );
    switch (step.type) {
      case "action":
      case "delay":
        return (
          <>
            {addAbove}
            {renderAddStep("Add step below", <ArrowDownToLineIcon />, {
              ...slot,
              index: slot.index + 1,
            })}
            <MenuItem icon={<CopyIcon />} onAction={() => onDuplicate(step.id)}>
              Duplicate
            </MenuItem>
            <MenuSeparator />
            {renderStepMoves(step.id)}
            <MenuSeparator />
            <MenuItem
              icon={<Trash2Icon />}
              variant="danger"
              onAction={() => onRemove(step.id)}
            >
              Remove step
            </MenuItem>
          </>
        );
      case "branch":
      case "waitForReview":
        // Nothing follows them: no step goes below. A Wait for review's paths
        // are the review's outcomes, none to add.
        return (
          <>
            {addAbove}
            {step.type === "branch" && renderAddPath(step)}
            <MenuSeparator />
            {renderStepMoves(step.id)}
            <MenuSeparator />
            <MenuItem
              icon={<Trash2Icon />}
              variant="danger"
              onAction={() => onRemove(step.id)}
            >
              {step.type === "branch"
                ? "Remove paths and their steps"
                : "Remove wait for review and its steps"}
            </MenuItem>
          </>
        );
      default:
        assertNever(step);
    }
  }

  function renderItems(target: NodeMenuTarget) {
    const { node, slot } = target;
    switch (node.kind) {
      case "trigger":
        return renderAddStep("Add step below", <ArrowDownToLineIcon />, {
          listId: ROOT_LIST_ID,
          index: 0,
        });
      case "path": {
        const { path, branch } = node;
        const isLastPath = branch.paths.length === 1;
        return (
          <>
            {renderAddStep("Add step below", <ArrowDownToLineIcon />, {
              listId: path.id,
              index: 0,
            })}
            {renderAddPath(branch)}
            <MenuSeparator />
            {renderPathMoves(path, branch)}
            <MenuSeparator />
            <MenuItem
              icon={<Trash2Icon />}
              variant="danger"
              disabled={isLastPath}
              subtitle={
                isLastPath ? "The only path can't be removed" : undefined
              }
              onAction={() => onRemove(path.id)}
            >
              Remove path and its steps
            </MenuItem>
          </>
        );
      }
      case "step":
        invariant(slot, "A step's menu opened without its place in the graph");
        return renderStepItems(node.step, slot);
      default:
        assertNever(node);
    }
  }

  return (
    <MenuRoot open={open} onOpenChange={onOpenChange}>
      {target && (
        <Menu
          anchor={target.anchor}
          align={target.align}
          aria-label="Node actions"
          fitContent
        >
          {renderItems(target)}
        </Menu>
      )}
    </MenuRoot>
  );
}
