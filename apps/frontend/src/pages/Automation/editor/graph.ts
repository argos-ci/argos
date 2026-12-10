import { AutomationActionInputSchema } from "@argos/schemas/automation-action";
import type { AutomationInputCondition } from "@argos/schemas/automation-condition";
import {
  createAutomationGraphInputSchema,
  createAutomationGraphSchema,
  type AutomationBranchPath,
  type AutomationBranchStep,
  type AutomationGraph,
  type AutomationStep,
} from "@argos/schemas/automation-graph";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { z } from "zod/v4";

/** An action as its form holds it. */
export type EditorAction = z.input<typeof AutomationActionInputSchema>;

// Conditions as a form holds them: a value can still be empty.
export type EditorGraph = AutomationGraph<
  EditorAction,
  AutomationInputCondition
>;
export type EditorStep = AutomationStep<EditorAction, AutomationInputCondition>;
export type EditorBranchStep = AutomationBranchStep<
  EditorAction,
  AutomationInputCondition
>;
export type EditorPath = AutomationBranchPath<
  EditorAction,
  AutomationInputCondition
>;
export type EditorActionStep = Extract<EditorStep, { type: "action" }>;

/** The id the trigger is selected by: it has none in the graph. */
export const TRIGGER_ID = "trigger";

/** The id of the step list under the trigger. Paths are lists by their id. */
export const ROOT_LIST_ID = "root";

/** Where a new step goes: a position in a list of steps. */
export type StepSlot = { listId: string; index: number };

export type StepKind = EditorAction["type"] | "branch";

const EditorGraphSchema = createAutomationGraphInputSchema(
  AutomationActionInputSchema,
);

const StoredGraphSchema = createAutomationGraphSchema(
  AutomationActionInputSchema,
);

/**
 * A rule's graph as the API returns it. A stored graph may lack an event or
 * an action, which saving it again asks for.
 */
export function parseEditorGraph(value: unknown): EditorGraph {
  return StoredGraphSchema.parse(value);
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
    default:
      assertNever(kind);
  }
}

/** A copy of an action, under an id of its own. */
export function copyActionStep(step: EditorActionStep): EditorActionStep {
  return { ...structuredClone(step), id: createNodeId() };
}

function mapStepLists(
  steps: EditorStep[],
  listId: string,
  fn: (listId: string, steps: EditorStep[]) => EditorStep[],
): EditorStep[] {
  const mapped = steps.map((step): EditorStep => {
    if (step.type === "action") {
      return step;
    }
    return {
      ...step,
      paths: step.paths.map((path) => ({
        ...path,
        steps: mapStepLists(path.steps, path.id, fn),
      })),
      otherwise: {
        ...step.otherwise,
        steps: mapStepLists(step.otherwise.steps, step.otherwise.id, fn),
      },
    };
  });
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
 * Insert a step. Nothing can follow a branch, so the steps after a branch
 * inserted mid-list move into its first path.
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
    if (step.type === "action" || after.length === 0) {
      return [...before, step, ...after];
    }
    const [first, ...rest] = step.paths;
    invariant(first, "A branch was inserted without a path");
    return [
      ...before,
      { ...step, paths: [{ ...first, steps: after }, ...rest] },
    ];
  });
}

/** Remove a step, with every step under it when it is a branch. */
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
      if (step.type === "action") {
        continue;
      }
      for (const path of step.paths) {
        if (path.id === id) {
          return { kind: "path", path, branch: step };
        }
        const found = search(path.steps);
        if (found) {
          return found;
        }
      }
      const found = search(step.otherwise.steps);
      if (found) {
        return found;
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
      if (step.type === "action") {
        continue;
      }
      for (const list of [...step.paths, step.otherwise]) {
        const found = search(list.id, list.steps);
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

/**
 * The trigger, step or path a field of the graph belongs to, such as one an
 * issue or a server error names: the deepest node on its path.
 */
export function findNodeIdAt(
  graph: EditorGraph,
  path: readonly PropertyKey[],
): string | null {
  if (path[0] === "trigger") {
    return TRIGGER_ID;
  }
  let value: unknown = graph;
  let nodeId: string | null = null;
  for (const key of path) {
    value = getChild(value, key);
    const id = getChild(value, "id");
    if (typeof id === "string") {
      nodeId = id;
    }
  }
  return nodeId;
}

type GraphProblems = {
  /** The first problem of each node, by node id. */
  nodes: Map<string, string>;
  /** A problem about the graph as a whole, such as having no action. */
  graph: string | null;
};

function getActionSteps(steps: EditorStep[]): EditorActionStep[] {
  return steps.flatMap((step) =>
    step.type === "action"
      ? [step]
      : [
          ...step.paths.flatMap((path) => getActionSteps(path.steps)),
          ...getActionSteps(step.otherwise.steps),
        ],
  );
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
  const problems: GraphProblems = { nodes: new Map(), graph: null };
  for (const issue of result.error?.issues ?? []) {
    const nodeId = findNodeIdAt(graph, issue.path);
    if (!nodeId) {
      problems.graph ??= issue.message;
      continue;
    }
    if (!problems.nodes.has(nodeId)) {
      problems.nodes.set(nodeId, getIssueMessage(issue));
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
