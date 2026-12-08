import { invariant } from "@argos/util/invariant";

import type {
  AutomationActionRunStatus,
  AutomationRunStatus,
} from "@/gql/graphql";

import type { EditorGraph, EditorStep } from "./graph";

type EditorActionRun = {
  id: string;
  stepId: string;
  status: AutomationActionRunStatus;
  failureReason: string | null;
  completedAt: string | null;
};

/** A recent run of the rule, with the route it took. */
export type EditorRun = {
  id: string;
  createdAt: string;
  event: string;
  status: AutomationRunStatus;
  visitedNodeIds: string[];
  build: { number: number; branch: string | null } | null;
  actionRuns: EditorActionRun[];
};

/** A recent run of the rule, as the API returns it. */
export type ApiRun = Omit<EditorRun, "visitedNodeIds" | "actionRuns"> & {
  visitedNodeIds: string[] | null;
  actionRuns: (Omit<EditorActionRun, "stepId"> & {
    stepId: string | null;
    actionName: string;
  })[];
};

/**
 * Whether the canvas can show a run: one from before runs recorded their
 * route has nothing to lay over the graph.
 */
export function canShowRun(
  run: ApiRun,
): run is ApiRun & { visitedNodeIds: string[] } {
  return run.visitedNodeIds !== null;
}

/** A run as the API returns it, or null when the canvas can't show it. */
export function toEditorRun(run: ApiRun): EditorRun | null {
  if (!canShowRun(run)) {
    return null;
  }
  const { visitedNodeIds, actionRuns, ...rest } = run;
  return {
    ...rest,
    visitedNodeIds,
    // Written in the same insert as the route.
    actionRuns: actionRuns.map(({ stepId, ...actionRun }) => {
      invariant(
        stepId,
        "An automation run with a route has an action run without its step",
      );
      return { ...actionRun, stepId };
    }),
  };
}

/**
 * Where a node stands in a run: it went through it, took another path past
 * it, or the node was added to a list the run went through, after the run.
 * A node with no state sits inside one that has.
 */
type NodeRunState = "visited" | "skipped" | "added";

/** A run laid over the graph. */
export type RunView = {
  run: EditorRun;
  nodeStates: ReadonlyMap<string, NodeRunState>;
  /** The action run of each step it ran, by step id. */
  actionRuns: ReadonlyMap<string, EditorActionRun>;
  /** The graph changed since the run: steps were added or removed. */
  isOutdated: boolean;
};

export function getRunView(graph: EditorGraph, run: EditorRun): RunView {
  const visitedIds = new Set(run.visitedNodeIds);
  const nodeStates = new Map<string, NodeRunState>();
  const graphIds = new Set<string>();
  function visit(steps: EditorStep[], isEntered: boolean) {
    for (const step of steps) {
      graphIds.add(step.id);
      const isVisited = visitedIds.has(step.id);
      if (isEntered) {
        // A run goes through every step of a list it enters.
        nodeStates.set(step.id, isVisited ? "visited" : "added");
      }
      if (step.type === "action") {
        continue;
      }
      for (const list of [...step.paths, step.otherwise]) {
        graphIds.add(list.id);
        const isTaken = visitedIds.has(list.id);
        if (isVisited) {
          nodeStates.set(list.id, isTaken ? "visited" : "skipped");
        }
        visit(list.steps, isTaken);
      }
    }
  }
  visit(graph.steps, true);
  return {
    run,
    nodeStates,
    actionRuns: new Map(
      run.actionRuns.map((actionRun) => [actionRun.stepId, actionRun]),
    ),
    isOutdated:
      run.visitedNodeIds.some((id) => !graphIds.has(id)) ||
      [...nodeStates.values()].includes("added"),
  };
}

/** What an action did in a run, or why it did nothing. */
export type StepRunResult = EditorActionRun | "skipped" | "added";

export function getStepRunResult(view: RunView, stepId: string): StepRunResult {
  return (
    view.actionRuns.get(stepId) ??
    (view.nodeStates.get(stepId) === "added" ? "added" : "skipped")
  );
}
