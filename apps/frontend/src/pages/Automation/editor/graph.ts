import {
  AutomationActionInputSchema,
  checkActionFitsEvents,
} from "@argos/schemas/automation-action";
import {
  checkConditionFitsEvents,
  getBuildCondition,
  getConditionEventsIssue,
  type AutomationInputCondition,
} from "@argos/schemas/automation-condition";
import {
  AUTOMATION_EVENT_LABELS,
  AutomationEvents,
  BUILD_AUTOMATION_EVENTS,
  type AutomationEvent,
} from "@argos/schemas/automation-event";
import {
  checkReviewWaitFitsEvents,
  createAutomationGraphInputSchema,
  createAutomationGraphSchema,
  getAutomationStepPaths,
  mapAutomationStepPaths,
  type AutomationBranchPath,
  type AutomationBranchStep,
  type AutomationGraph,
  type AutomationReviewWaitStep,
  type AutomationStep,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { z } from "zod/v4";

import { checkIsNotCondition } from "@/util/automation";

/** An action as its form holds it. */
export type EditorAction = z.input<typeof AutomationActionInputSchema>;

// Conditions as a form holds them: a value can still be empty.
export type EditorGraph = AutomationGraph<
  EditorAction,
  AutomationInputCondition
>;
type ConditionGroup = EditorGraph["trigger"]["when"];
export type EditorStep = AutomationStep<EditorAction, AutomationInputCondition>;
export type EditorBranchStep = AutomationBranchStep<
  EditorAction,
  AutomationInputCondition
>;
export type EditorPath = AutomationBranchPath<
  EditorAction,
  AutomationInputCondition
>;
type EditorActionStep = Extract<EditorStep, { type: "action" }>;
export type EditorWaitStep = Extract<
  EditorStep,
  { type: "delay" | "waitForReview" }
>;
export type EditorReviewWaitStep = AutomationReviewWaitStep<
  EditorAction,
  AutomationInputCondition
>;

/** The id the trigger is selected by: it has none in the graph. */
export const TRIGGER_ID = "trigger";

/** The id of the step list under the trigger. Paths are lists by their id. */
export const ROOT_LIST_ID = "root";

/** Where a new step goes: a position in a list of steps. */
export type StepSlot = { listId: string; index: number };

export type StepKind =
  | EditorAction["type"]
  | "branch"
  | "delay"
  | "waitForReview";

const EditorGraphSchema = createAutomationGraphInputSchema(
  AutomationActionInputSchema,
);

const StoredGraphSchema = createAutomationGraphSchema(
  AutomationActionInputSchema,
);

/** A build runs in one of two modes: not in one is in the other. */
const OTHER_BUILD_MODES = { ci: "monitoring", monitoring: "ci" } as const;

/**
 * A condition as the panel can edit it. Rules from before the panel offered
 * only "is" for a build mode may test one with "is not": the other mode.
 */
function normalizeCondition(
  condition: AutomationInputCondition,
): AutomationInputCondition {
  if (!checkIsNotCondition(condition)) {
    return condition;
  }
  const negated = getBuildCondition(condition);
  if (negated.type !== "build-mode") {
    return condition;
  }
  return {
    type: "build-mode",
    value: negated.value ? OTHER_BUILD_MODES[negated.value] : null,
  };
}

function normalizeConditionGroup<T extends { when: ConditionGroup }>(
  node: T,
): T {
  const { when } = node;
  return {
    ...node,
    when: { ...when, conditions: when.conditions.map(normalizeCondition) },
  };
}

/**
 * A rule's graph as the API returns it. A stored graph may lack an event or
 * an action, which saving it again asks for.
 */
export function parseEditorGraph(value: unknown): EditorGraph {
  const graph: EditorGraph = StoredGraphSchema.parse(value);
  return updateBranchPaths(
    { ...graph, trigger: normalizeConditionGroup(graph.trigger) },
    (paths) => paths.map(normalizeConditionGroup),
  );
}

/**
 * A rule's graph as the API returns it, or null when this page can't read
 * it, for a list to fall back on what it can show without it.
 */
export function safeParseEditorGraph(value: unknown): EditorGraph | null {
  const result = StoredGraphSchema.safeParse(value);
  return result.success ? result.data : null;
}

function createNodeId() {
  return crypto.randomUUID();
}

export function createEmptyGraph(): EditorGraph {
  return {
    version: 1,
    trigger: {
      events: ["build.completed"],
      when: { match: "all", conditions: [] },
    },
    steps: [],
  };
}

/**
 * The name of a path added to a branch: one past the highest "Path N" there,
 * so no two paths share a name.
 */
export function getNewPathName(paths: EditorPath[]) {
  const numbers = paths.map((path) => {
    const match = /^Path (\d+)$/.exec(path.name);
    return match ? Number(match[1]) : 0;
  });
  return `Path ${Math.max(paths.length, ...numbers) + 1}`;
}

/** A path's name, or what stands for it until it has one. */
export function getPathName(path: EditorPath) {
  return path.name || "Unnamed path";
}

export function createPath(name: string): EditorPath {
  return {
    id: createNodeId(),
    name,
    when: { match: "all", conditions: [] },
    steps: [],
  };
}

export function createStep(kind: StepKind): EditorStep {
  const id = createNodeId();
  switch (kind) {
    case "sendSlackMessage":
      return {
        id,
        type: "action",
        action: { type: kind, payload: { name: "", slackId: "" } },
      };
    case "sendMsTeamsMessage":
    case "sendDiscordMessage":
    case "callWebhook":
      return {
        id,
        type: "action",
        action: { type: kind, payload: { webhookId: "" } },
      };
    case "requestReview":
      return {
        id,
        type: "action",
        action: { type: kind, payload: { userIds: [] } },
      };
    case "sendEmail":
      return {
        id,
        type: "action",
        action: { type: kind, payload: { userIds: [], emails: [], note: "" } },
      };
    case "branch":
      return {
        id,
        type: "branch",
        paths: [createPath("Path 1")],
        otherwise: { id: createNodeId(), steps: [] },
      };
    case "delay":
      return { id, type: "delay", minutes: 60 };
    case "waitForReview":
      return {
        id,
        type: "waitForReview",
        timeoutMinutes: 24 * 60,
        approved: { id: createNodeId(), steps: [] },
        rejected: { id: createNodeId(), steps: [] },
        timedOut: { id: createNodeId(), steps: [] },
      };
    default:
      assertNever(kind);
  }
}

/** A delay's duration, or a Wait for review's timeout. */
export function getWaitMinutes(step: EditorWaitStep) {
  return step.type === "delay" ? step.minutes : step.timeoutMinutes;
}

export function setWaitMinutes(step: EditorStep, minutes: number): EditorStep {
  switch (step.type) {
    case "delay":
      return { ...step, minutes };
    case "waitForReview":
      return { ...step, timeoutMinutes: minutes };
    default:
      return step;
  }
}

/**
 * A copy of a step under an id of its own, to insert right after it. A step
 * with paths has none: its copy would have to follow it.
 */
export function copyStep(step: EditorStep): EditorStep {
  return { ...structuredClone(step), id: createNodeId() };
}

function mapStepPaths(
  step: EditorStep,
  fn: (list: { id: string; steps: EditorStep[] }) => EditorStep[],
): EditorStep {
  return step.type === "action" ? step : mapAutomationStepPaths(step, fn);
}

function mapStepLists(
  steps: EditorStep[],
  listId: string,
  fn: (listId: string, steps: EditorStep[]) => EditorStep[],
): EditorStep[] {
  const mapped = steps.map((step) =>
    mapStepPaths(step, (list) => mapStepLists(list.steps, list.id, fn)),
  );
  return fn(listId, mapped);
}

/**
 * The graph with `fn` applied to each of its step lists, the deepest first.
 */
function updateStepLists(
  graph: EditorGraph,
  fn: (listId: string, steps: EditorStep[]) => EditorStep[],
): EditorGraph {
  return { ...graph, steps: mapStepLists(graph.steps, ROOT_LIST_ID, fn) };
}

/**
 * Insert a step. Nothing can follow a branch or a Wait for review, so the
 * steps after one inserted mid-list move into its first path.
 */
export function insertStep(
  graph: EditorGraph,
  slot: StepSlot,
  step: EditorStep,
): EditorGraph {
  return updateStepLists(graph, (listId, steps) => {
    if (listId !== slot.listId) {
      return steps;
    }
    const before = steps.slice(0, slot.index);
    const after = steps.slice(slot.index);
    const [first] = getAutomationStepPaths(step);
    if (!first || after.length === 0) {
      return [...before, step, ...after];
    }
    return [
      ...before,
      mapStepPaths(step, (list) =>
        list.id === first.path.id ? after : list.steps,
      ),
    ];
  });
}

/** Remove a step, with every step under it when it has paths. */
export function removeStep(graph: EditorGraph, stepId: string): EditorGraph {
  return updateStepLists(graph, (_listId, steps) =>
    steps.filter((step) => step.id !== stepId),
  );
}

export function updateStep(
  graph: EditorGraph,
  stepId: string,
  fn: (step: EditorStep) => EditorStep,
): EditorGraph {
  return updateStepLists(graph, (_listId, steps) =>
    steps.map((step) => (step.id === stepId ? fn(step) : step)),
  );
}

function updateBranchPaths(
  graph: EditorGraph,
  fn: (paths: EditorPath[]) => EditorPath[],
): EditorGraph {
  return updateStepLists(graph, (_listId, steps) =>
    steps.map((step) =>
      step.type === "branch" ? { ...step, paths: fn(step.paths) } : step,
    ),
  );
}

export function updatePath(
  graph: EditorGraph,
  pathId: string,
  fn: (path: EditorPath) => EditorPath,
): EditorGraph {
  return updateBranchPaths(graph, (paths) =>
    paths.map((path) => (path.id === pathId ? fn(path) : path)),
  );
}

/** Add a path at the end of a branch, before Otherwise. */
export function addPath(
  graph: EditorGraph,
  branchId: string,
  path: EditorPath,
): EditorGraph {
  return updateStep(graph, branchId, (step) =>
    step.type === "branch" ? { ...step, paths: [...step.paths, path] } : step,
  );
}

/** Remove a path from its branch. A branch keeps at least one. */
export function removePath(graph: EditorGraph, pathId: string): EditorGraph {
  return updateBranchPaths(graph, (paths) =>
    paths.filter((path) => path.id !== pathId),
  );
}

/** One place back (-1), towards the trigger or the left, or forward (1). */
export type MoveOffset = -1 | 1;

function swap<T>(items: T[], index: number, offset: MoveOffset): T[] {
  const other = items[index + offset];
  const item = items[index];
  if (item === undefined || other === undefined) {
    return items;
  }
  const next = [...items];
  next[index] = other;
  next[index + offset] = item;
  return next;
}

/** The steps of a list, by its id. */
function findStepList(graph: EditorGraph, listId: string): EditorStep[] | null {
  if (listId === ROOT_LIST_ID) {
    return graph.steps;
  }
  function search(steps: EditorStep[]): EditorStep[] | null {
    for (const step of steps) {
      for (const { path } of getAutomationStepPaths(step)) {
        const found = path.id === listId ? path.steps : search(path.steps);
        if (found) {
          return found;
        }
      }
    }
    return null;
  }
  return search(graph.steps);
}

/** The steps nothing can follow, as their node names them. */
const PATH_ENDING_STEP_TITLES = {
  branch: "Paths",
  waitForReview: "Wait for review",
} as const;

/**
 * Why a step can't move one place up or down its path, or null when it can.
 * A step with paths ends its own, so no step can go below one.
 */
export function getStepMoveBlocker(
  graph: EditorGraph,
  stepId: string,
  offset: MoveOffset,
): string | null {
  const slot = findStepSlot(graph, stepId);
  const steps = slot && findStepList(graph, slot.listId);
  const step = slot && steps?.[slot.index];
  invariant(slot && step, "A step not in the graph was moved");
  const other = steps[slot.index + offset];
  if (!other) {
    return offset < 0 ? "Already first" : "Already last";
  }
  const above = offset < 0 ? step : other;
  if (above.type === "branch" || above.type === "waitForReview") {
    return `Nothing can go after ${PATH_ENDING_STEP_TITLES[above.type]}`;
  }
  return null;
}

/** Move a step one place up or down its path. */
export function moveStep(
  graph: EditorGraph,
  stepId: string,
  offset: MoveOffset,
): EditorGraph {
  return updateStepLists(graph, (_listId, steps) => {
    const index = steps.findIndex((step) => step.id === stepId);
    return index === -1 ? steps : swap(steps, index, offset);
  });
}

/** Why a path can't move one place left or right, or null when it can. */
export function getPathMoveBlocker(
  branch: EditorBranchStep,
  pathId: string,
  offset: MoveOffset,
): string | null {
  const index = branch.paths.findIndex((path) => path.id === pathId);
  invariant(index !== -1, "A path was moved out of a branch it isn't in");
  const target = index + offset;
  if (target < 0) {
    return "Already first";
  }
  return target >= branch.paths.length ? "Otherwise stays last" : null;
}

/** Move a path one place left or right: Otherwise stays last. */
export function movePath(
  graph: EditorGraph,
  pathId: string,
  offset: MoveOffset,
): EditorGraph {
  return updateBranchPaths(graph, (paths) => {
    const index = paths.findIndex((path) => path.id === pathId);
    return index === -1 ? paths : swap(paths, index, offset);
  });
}

/** The names of a branch's paths, in the order they are tested. */
export function getBranchPathNames(branch: EditorBranchStep) {
  return [...branch.paths.map(getPathName), "Otherwise"];
}

export type EditorNode =
  | { kind: "trigger" }
  | { kind: "step"; step: EditorStep }
  | { kind: "path"; path: EditorPath; branch: EditorBranchStep };

/** The trigger, step or branch path an id selects, if it still exists. */
export function findNode(graph: EditorGraph, id: string): EditorNode | null {
  if (id === TRIGGER_ID) {
    return { kind: "trigger" };
  }
  function search(steps: EditorStep[]): EditorNode | null {
    for (const step of steps) {
      if (step.id === id) {
        return { kind: "step", step };
      }
      if (step.type === "branch") {
        const path = step.paths.find((path) => path.id === id);
        if (path) {
          return { kind: "path", path, branch: step };
        }
      }
      for (const { path } of getAutomationStepPaths(step)) {
        const found = search(path.steps);
        if (found) {
          return found;
        }
      }
    }
    return null;
  }
  return search(graph.steps);
}

/** Where a step sits: its list, and its index in that list. */
export function findStepSlot(
  graph: EditorGraph,
  stepId: string,
): StepSlot | null {
  function search(listId: string, steps: EditorStep[]): StepSlot | null {
    for (const [index, step] of steps.entries()) {
      if (step.id === stepId) {
        return { listId, index };
      }
      for (const { path } of getAutomationStepPaths(step)) {
        const found = search(path.id, path.steps);
        if (found) {
          return found;
        }
      }
    }
    return null;
  }
  return search(ROOT_LIST_ID, graph.steps);
}

function getChild(value: unknown, key: PropertyKey): unknown {
  return typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

/** A node, and the path to a field under it. */
type NodeField = { id: string; node: EditorNode; field: PropertyKey[] };

/**
 * The trigger, step or path a field of the graph belongs to, such as one an
 * issue or a server error names: the deepest node on its path that can be
 * selected. Otherwise and the paths of a Wait for review can't, so what is
 * about them is about their step.
 */
function findNodeFieldAt(
  graph: EditorGraph,
  path: readonly PropertyKey[],
): NodeField | null {
  if (path[0] === "trigger") {
    return { id: TRIGGER_ID, node: { kind: "trigger" }, field: path.slice(1) };
  }
  let value: unknown = graph;
  let found: NodeField | null = null;
  for (const [index, key] of path.entries()) {
    value = getChild(value, key);
    const id = getChild(value, "id");
    const node = typeof id === "string" ? findNode(graph, id) : null;
    if (typeof id === "string" && node) {
      found = { id, node, field: path.slice(index + 1) };
    }
  }
  return found;
}

export function findNodeIdAt(graph: EditorGraph, path: readonly PropertyKey[]) {
  return findNodeFieldAt(graph, path)?.id ?? null;
}

type GraphProblems = {
  /** The first problem of each node, by node id. */
  nodes: Map<string, string>;
  /**
   * The problems no field of a node's panel shows, by node id, for the panel
   * to list: a step the trigger's events can't run, a branch nested too deep.
   */
  panels: Map<string, string[]>;
  /** A problem about the graph as a whole, such as having no action. */
  graph: string | null;
};

/** What the trigger's events make of a group's first condition they can't run. */
function getConditionsEventsIssue(
  when: ConditionGroup,
  events: readonly AutomationEvent[],
) {
  for (const condition of when.conditions) {
    const issue = getConditionEventsIssue(
      getBuildCondition(condition).type,
      events,
    );
    if (issue) {
      return issue;
    }
  }
  return null;
}

/**
 * Whether a field of a conditions form shows an issue at `field`, under the
 * group: the conditions' events are checked against the trigger, which the
 * form knows nothing of.
 */
function checkIsConditionsFieldIssue(
  when: ConditionGroup,
  field: PropertyKey[],
  message: string,
  events: readonly AutomationEvent[],
) {
  const [key, ...rest] = field;
  if (key === "conditions" && rest.length === 0) {
    return message !== getConditionsEventsIssue(when, events);
  }
  return key === "conditions" || key === "match";
}

/**
 * Whether a field of the node's panel shows an issue about it, rather than
 * the panel listing it: each panel's form checks its own fields with the
 * schema the graph's come from.
 */
function checkIsFieldIssue(
  graph: EditorGraph,
  { node, field }: NodeField,
  message: string,
) {
  const [key, ...rest] = field;
  const { events } = graph.trigger;
  switch (node.kind) {
    case "trigger":
      if (key === "when") {
        return checkIsConditionsFieldIssue(
          graph.trigger.when,
          rest,
          message,
          events,
        );
      }
      return key === "events" || (key === "schedule" && rest.length > 0);
    case "path":
      if (key === "when") {
        return checkIsConditionsFieldIssue(
          node.path.when,
          rest,
          message,
          events,
        );
      }
      return key === "name";
    case "step":
      return checkIsStepFieldIssue(node.step, field);
    default:
      assertNever(node);
  }
}

function checkIsStepFieldIssue(step: EditorStep, field: PropertyKey[]) {
  const [key, ...rest] = field;
  switch (step.type) {
    case "action":
      // Right on the action: the trigger's events can't run it.
      return key === "action" && rest.length > 0;
    case "delay":
      return key === "minutes";
    case "waitForReview":
      return key === "timeoutMinutes";
    case "branch":
      return false;
    default:
      assertNever(step);
  }
}

/** Every step, on every path, in the order the canvas draws them. */
function getAllSteps(steps: EditorStep[]): EditorStep[] {
  return steps.flatMap((step) => [
    step,
    ...getAutomationStepPaths(step).flatMap(({ path }) =>
      getAllSteps(path.steps),
    ),
  ]);
}

export function countSteps(graph: EditorGraph) {
  return getAllSteps(graph.steps).length;
}

/**
 * How deep each list of steps is, by list id: the steps under the trigger
 * are at 0, those in the paths of one of them at 1.
 */
export function getListDepths(graph: EditorGraph) {
  const depths = new Map<string, number>([[ROOT_LIST_ID, 0]]);
  function visit(steps: EditorStep[], depth: number) {
    for (const step of steps) {
      for (const { path } of getAutomationStepPaths(step)) {
        depths.set(path.id, depth + 1);
        visit(path.steps, depth + 1);
      }
    }
  }
  visit(graph.steps, 0);
  return depths;
}

function getActionSteps(steps: EditorStep[]): EditorActionStep[] {
  return getAllSteps(steps).filter((step) => step.type === "action");
}

/** The actions of every path, in the order the canvas draws them. */
export function getGraphActions(graph: EditorGraph): EditorAction[] {
  return getActionSteps(graph.steps).map((step) => step.action);
}

function getStepKind(step: EditorStep): StepKind {
  return step.type === "action" ? step.action.type : step.type;
}

function checkStepFitsEvent(kind: StepKind, event: AutomationEvent) {
  switch (kind) {
    case "branch":
      // A branch tests conditions, and a branch condition fits every event
      // with a build.
      return checkConditionFitsEvents("build-branch", [event]);
    case "delay":
      return true;
    case "waitForReview":
      return checkReviewWaitFitsEvents([event]);
    default:
      return checkActionFitsEvents(kind, [event]);
  }
}

/** The first of the trigger's events a step can't run on, if any. */
function getStepMisfitEvent(
  kind: StepKind,
  events: readonly AutomationEvent[],
) {
  return events.find((event) => !checkStepFitsEvent(kind, event)) ?? null;
}

/** "a schedule", or the event's name, as a sentence ends with it. */
export function formatEventPlace(event: AutomationEvent) {
  return event === AutomationEvents.Schedule
    ? "a schedule"
    : AUTOMATION_EVENT_LABELS[event];
}

/**
 * Why a step can't run on the trigger's events, short enough for its node
 * and the menu adding it, or null when it can.
 */
export function getStepMisfit(
  kind: StepKind,
  events: readonly AutomationEvent[],
): string | null {
  const event = getStepMisfitEvent(kind, events);
  if (!event) {
    return null;
  }
  if (kind === "waitForReview") {
    return `Needs ${AUTOMATION_EVENT_LABELS[AutomationEvents.BuildCompleted]} only`;
  }
  return `Doesn't run on ${formatEventPlace(event)}`;
}

/** A step the trigger's events can't run, and the first event it can't. */
export type StepMisfit = { step: EditorStep; event: AutomationEvent };

/** The steps the trigger's events can't run, in the order the canvas draws them. */
export function getMisfitSteps(graph: EditorGraph): StepMisfit[] {
  return getAllSteps(graph.steps).flatMap((step) => {
    const event = getStepMisfitEvent(getStepKind(step), graph.trigger.events);
    return event ? [{ step, event }] : [];
  });
}

/**
 * Why the trigger's events can't test a group's conditions, short enough for
 * its node, or null when they can. Like the API, nothing is checked against
 * a trigger without events.
 */
function getConditionsMisfit(
  when: ConditionGroup,
  events: readonly AutomationEvent[],
) {
  if (events.length === 0) {
    return null;
  }
  const type = when.conditions
    .map((condition) => getBuildCondition(condition).type)
    .find((type) => !checkConditionFitsEvents(type, events));
  if (!type) {
    return null;
  }
  if (events.includes(AutomationEvents.Schedule)) {
    return "No conditions on a schedule";
  }
  const [only, ...others] = BUILD_AUTOMATION_EVENTS.filter((event) =>
    checkConditionFitsEvents(type, [event]),
  );
  return only && others.length === 0
    ? `Needs ${AUTOMATION_EVENT_LABELS[only]} only`
    : getConditionEventsIssue(type, events);
}

/**
 * What the trigger's events can't run, by node id: a short message for the
 * node, and one for its panel when the API has none to say about the node.
 */
function getEventMisfits(graph: EditorGraph) {
  const { trigger } = graph;
  const misfits = new Map<string, { node: string; panel: string | null }>();
  const triggerMisfit = getConditionsMisfit(trigger.when, trigger.events);
  if (triggerMisfit) {
    misfits.set(TRIGGER_ID, { node: triggerMisfit, panel: null });
  }
  for (const step of getAllSteps(graph.steps)) {
    const kind = getStepKind(step);
    const misfit = getStepMisfit(kind, trigger.events);
    if (misfit) {
      misfits.set(step.id, {
        node: misfit,
        panel:
          kind === "branch"
            ? "Paths don't run on a schedule, which has no build to test."
            : null,
      });
    }
    if (step.type === "branch") {
      for (const path of step.paths) {
        const pathMisfit = getConditionsMisfit(path.when, trigger.events);
        if (pathMisfit) {
          misfits.set(path.id, { node: pathMisfit, panel: null });
        }
      }
    }
  }
  return misfits;
}

/** A condition's own problem reads "Required": the node names its group. */
function getIssueMessage(issue: z.core.$ZodIssue) {
  const isInCondition =
    issue.path.includes("conditions") && issue.path.at(-1) !== "conditions";
  return isInCondition ? "Complete the conditions" : issue.message;
}

/** The names of what actions reach, as the editor shows them. */
export type TargetNames = {
  /** The name of each Teams and Discord channel, by webhook id. */
  channels: Record<string, string>;
  /** The name of each project member, by user id. */
  members: Record<string, string>;
  /**
   * The endpoint of each webhook covering the project, by id. Null when the
   * viewer can't see the account's webhooks.
   */
  webhooks: Record<string, string> | null;
};

function hasFormerMember(userIds: string[], names: TargetNames) {
  return userIds.some((userId) => !Object.hasOwn(names.members, userId));
}

/** Why the action can't run as it is, though its fields are complete. */
function getTargetProblem(action: EditorAction, names: TargetNames) {
  switch (action.type) {
    case "sendSlackMessage":
      return null;
    case "sendMsTeamsMessage":
    case "sendDiscordMessage":
      return action.payload.webhookId &&
        !Object.hasOwn(names.channels, action.payload.webhookId)
        ? "Channel deleted"
        : null;
    case "callWebhook":
      return names.webhooks &&
        action.payload.webhookId &&
        !Object.hasOwn(names.webhooks, action.payload.webhookId)
        ? "Webhook deleted"
        : null;
    case "requestReview":
      return hasFormerMember(action.payload.userIds, names)
        ? "A reviewer left the project"
        : null;
    case "sendEmail":
      return hasFormerMember(action.payload.userIds, names)
        ? "A recipient left the project"
        : null;
    default:
      assertNever(action);
  }
}

/**
 * What stops the graph from being saved, where the person can fix it: the
 * checks the API runs, the channels and webhooks the account no longer has,
 * and the reviewers and recipients no longer in the project.
 */
export function getGraphProblems(
  graph: EditorGraph,
  names: TargetNames,
): GraphProblems {
  const result = EditorGraphSchema.safeParse(graph);
  const problems: GraphProblems = {
    nodes: new Map(),
    panels: new Map(),
    graph: null,
  };
  // First, in a few words: the trigger, or the step, is what to change.
  for (const [id, misfit] of getEventMisfits(graph)) {
    problems.nodes.set(id, misfit.node);
    if (misfit.panel) {
      problems.panels.set(id, [misfit.panel]);
    }
  }
  for (const issue of result.error?.issues ?? []) {
    const at = findNodeFieldAt(graph, issue.path);
    if (!at) {
      problems.graph ??= issue.message;
      continue;
    }
    if (!problems.nodes.has(at.id)) {
      problems.nodes.set(at.id, getIssueMessage(issue));
    }
    const listed = problems.panels.get(at.id) ?? [];
    if (
      !checkIsFieldIssue(graph, at, issue.message) &&
      !listed.includes(issue.message)
    ) {
      problems.panels.set(at.id, [...listed, issue.message]);
    }
  }
  for (const { id, action } of getActionSteps(graph.steps)) {
    const problem = getTargetProblem(action, names);
    if (problem && !problems.nodes.has(id)) {
      problems.nodes.set(id, problem);
    }
  }
  return problems;
}
