import { getAutomationStepPaths } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";

import {
  AutomationRunStatus,
  type AutomationActionRunStatus,
  type AutomationRunCancelReason,
} from "@/gql/graphql";

import type { EditorGraph, EditorStep } from "./graph";

type EditorActionRun = {
  id: string;
  stepId: string;
  status: AutomationActionRunStatus;
  failureReason: string | null;
  completedAt: string | null;
};

/** The Delay or Wait for review step a run waits at, or was cancelled at. */
export type EditorRunWait =
  | { stepId: string; state: "waiting"; until: string }
  | { stepId: string; state: "cancelled"; reason: AutomationRunCancelReason };

/** A recent run of the rule, with the route it took. */
export type EditorRun = {
  id: string;
  createdAt: string;
  event: string;
  status: AutomationRunStatus;
  visitedNodeIds: string[];
  build: { number: number; branch: string | null } | null;
  actionRuns: EditorActionRun[];
  wait: EditorRunWait | null;
};

/** A recent run of the rule, as the API returns it. */
export type ApiRun = Omit<
  EditorRun,
  "visitedNodeIds" | "actionRuns" | "wait"
> & {
  visitedNodeIds: string[] | null;
  actionRuns: (Omit<EditorActionRun, "stepId"> & {
    stepId: string | null;
    actionName: string;
  })[];
  waitStepId: string | null;
  waitUntil: string | null;
  cancelReason: AutomationRunCancelReason | null;
};

/** A resumed run keeps no wait step; a cancelled one keeps it, with why. */
function getRunWait(
  run: Pick<ApiRun, "waitStepId" | "waitUntil" | "cancelReason">,
): EditorRunWait | null {
  const { waitStepId: stepId, waitUntil, cancelReason } = run;
  if (stepId && waitUntil) {
    return { stepId, state: "waiting", until: waitUntil };
  }
  if (stepId && cancelReason) {
    return { stepId, state: "cancelled", reason: cancelReason };
  }
  return null;
}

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
  const {
    visitedNodeIds,
    actionRuns,
    waitStepId,
    waitUntil,
    cancelReason,
    ...rest
  } = run;
  return {
    ...rest,
    visitedNodeIds,
    wait: getRunWait({ waitStepId, waitUntil, cancelReason }),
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
 * it, the node was added to a list the run went through, after the run, or
 * comes after the step where the run waits, or stopped. A node with no state
 * sits inside one that has.
 */
type NodeRunState = "visited" | "skipped" | "added" | "unreached";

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
  // A scheduled run without activity to send went through no step.
  const isSkipped = run.status === AutomationRunStatus.Skipped;
  function visit(steps: EditorStep[], isEntered: boolean) {
    // Past the step where the run waits or stopped, nothing ran yet.
    let isReached = !isSkipped;
    for (const step of steps) {
      graphIds.add(step.id);
      const isVisited = visitedIds.has(step.id);
      if (isEntered) {
        // A run goes through every step of a list it enters.
        nodeStates.set(
          step.id,
          !isReached ? "unreached" : isVisited ? "visited" : "added",
        );
      }
      const isStop = isVisited && step.id === run.wait?.stepId;
      for (const { path: list } of getAutomationStepPaths(step)) {
        graphIds.add(list.id);
        const isTaken = visitedIds.has(list.id);
        if (isVisited) {
          nodeStates.set(
            list.id,
            isStop ? "unreached" : isTaken ? "visited" : "skipped",
          );
        }
        visit(list.steps, isTaken);
      }
      if (isStop) {
        isReached = false;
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
export type StepRunResult =
  | EditorActionRun
  | "skipped"
  | "added"
  | "noActivity"
  | EditorRunWait["state"];

export function getStepRunResult(view: RunView, stepId: string): StepRunResult {
  const actionRun = view.actionRuns.get(stepId);
  if (actionRun) {
    return actionRun;
  }
  switch (view.nodeStates.get(stepId)) {
    case "added":
      return "added";
    case "unreached":
      if (view.run.status === AutomationRunStatus.Skipped) {
        return "noActivity";
      }
      invariant(view.run.wait, "A run left a step unreached without a wait");
      return view.run.wait.state;
    default:
      return "skipped";
  }
}

/** The run's wait, when it waits at this step or was cancelled there. */
export function getStepWaitRun(view: RunView, stepId: string) {
  const { wait, event } = view.run;
  return wait?.stepId === stepId ? { wait, event } : null;
}
