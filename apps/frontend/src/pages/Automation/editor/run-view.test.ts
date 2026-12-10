import { describe, expect, it } from "vitest";

import {
  AutomationActionRunStatus,
  AutomationRunCancelReason,
  AutomationRunStatus,
} from "@/gql/graphql";

import type { EditorGraph, EditorStep } from "./graph";
import {
  getRunView,
  getStepRunResult,
  getStepWaitRun,
  toEditorRun,
  type EditorRunWait,
} from "./run-view";

function action(id: string): EditorStep {
  return {
    id,
    type: "action",
    action: { type: "sendDiscordMessage", payload: { webhookId: "1" } },
  };
}

function branch(
  id: string,
  paths: Record<string, EditorStep[]>,
  otherwise: EditorStep[] = [],
): EditorStep {
  return {
    id,
    type: "branch",
    paths: Object.entries(paths).map(([pathId, steps]) => ({
      id: pathId,
      name: pathId,
      when: { match: "all", conditions: [] },
      steps,
    })),
    otherwise: { id: `${id}-otherwise`, steps: otherwise },
  };
}

// before, then a branch: "a" posts, "b" holds a nested branch, Otherwise posts.
const graph: EditorGraph = {
  version: 1,
  trigger: {
    events: ["build.completed"],
    when: { match: "all", conditions: [] },
  },
  steps: [
    action("before"),
    branch(
      "outer",
      {
        a: [action("a-post")],
        b: [branch("inner", { c: [action("c-post")] }, [action("d-post")])],
      },
      [action("otherwise-post")],
    ),
  ],
};

function viewOf(
  visitedNodeIds: string[],
  target: EditorGraph = graph,
  wait: EditorRunWait | null = null,
) {
  return getRunView(target, {
    id: "run",
    createdAt: "2026-12-08T10:00:00.000Z",
    event: "build.completed",
    status: AutomationRunStatus.Success,
    visitedNodeIds,
    wait,
    build: null,
    actionRuns: [
      {
        id: "before-run",
        stepId: "before",
        status: AutomationActionRunStatus.Success,
        failureReason: null,
        completedAt: null,
      },
    ],
  });
}

describe("getRunView", () => {
  const view = viewOf([
    "before",
    "outer",
    "b",
    "inner",
    "inner-otherwise",
    "d-post",
  ]);

  it.each([
    ["a step it ran", "before", "visited"],
    ["the path it took", "b", "visited"],
    ["a path of a branch it went through, not taken", "a", "skipped"],
    ["Otherwise, not taken", "outer-otherwise", "skipped"],
    ["the nested Otherwise it took", "inner-otherwise", "visited"],
    ["a nested path not taken", "c", "skipped"],
    [
      "a step inside a path not taken, which fades with it",
      "a-post",
      undefined,
    ],
  ])("marks %s", (_name, id, state) => {
    expect(view.nodeStates.get(id)).toBe(state);
  });

  it("tells what each action did", () => {
    expect(getStepRunResult(view, "before")).toMatchObject({
      id: "before-run",
    });
    expect(getStepRunResult(view, "a-post")).toBe("skipped");
  });

  it("is current when the graph has every step it went through", () => {
    expect(view.isOutdated).toBe(false);
  });

  it("flags a step added after the run", () => {
    const changed: EditorGraph = {
      ...graph,
      steps: [action("added"), ...graph.steps],
    };
    const outdated = viewOf(["before", "outer", "a", "a-post"], changed);
    expect(outdated.nodeStates.get("added")).toBe("added");
    expect(getStepRunResult(outdated, "added")).toBe("added");
    expect(outdated.isOutdated).toBe(true);
  });

  it("flags a step removed after the run", () => {
    expect(viewOf(["before", "gone", "outer", "a", "a-post"]).isOutdated).toBe(
      true,
    );
  });
});

describe("a run that waits", () => {
  const waiting: EditorGraph = {
    ...graph,
    steps: [
      { id: "delay", type: "delay", minutes: 60 },
      {
        id: "wait",
        type: "waitForReview",
        timeoutMinutes: 60,
        approved: { id: "approved", steps: [] },
        rejected: { id: "rejected", steps: [] },
        timedOut: { id: "timed-out", steps: [] },
      },
    ],
  };

  it("hasn't reached the steps after its wait, nor the paths of it", () => {
    const view = viewOf(["delay"], waiting, {
      stepId: "delay",
      state: "waiting",
      until: "2026-12-08T11:00:00.000Z",
    });
    expect(view.nodeStates.get("wait")).toBe("unreached");
    expect(view.isOutdated).toBe(false);
    expect(getStepRunResult(view, "wait")).toBe("waiting");
    expect(getStepWaitRun(view, "delay")).toEqual({
      wait: view.run.wait,
      event: "build.completed",
    });
  });

  it("stopped at a cancelled wait", () => {
    const view = viewOf(["delay", "wait"], waiting, {
      stepId: "wait",
      state: "cancelled",
      reason: AutomationRunCancelReason.Replaced,
    });
    expect(view.nodeStates.get("approved")).toBe("unreached");
    expect(getStepRunResult(view, "approved")).toBe("cancelled");
    expect(getStepWaitRun(view, "delay")).toBeNull();
  });
});

describe("toEditorRun", () => {
  const run = {
    id: "run",
    createdAt: "2026-12-08T10:00:00.000Z",
    event: "build.completed",
    status: AutomationRunStatus.Success,
    build: null,
    actionRuns: [],
    waitStepId: null,
    waitUntil: null,
    cancelReason: null,
  };

  it("leaves out a run from before routes were recorded", () => {
    expect(toEditorRun({ ...run, visitedNodeIds: null })).toBeNull();
  });

  it("keeps a run with its route", () => {
    expect(toEditorRun({ ...run, visitedNodeIds: ["before"] })).toEqual({
      id: "run",
      createdAt: "2026-12-08T10:00:00.000Z",
      event: "build.completed",
      status: AutomationRunStatus.Success,
      build: null,
      actionRuns: [],
      visitedNodeIds: ["before"],
      wait: null,
    });
  });

  it("keeps the wait of a cancelled run, with why", () => {
    expect(
      toEditorRun({
        ...run,
        visitedNodeIds: ["wait"],
        waitStepId: "wait",
        cancelReason: AutomationRunCancelReason.StepRemoved,
      })?.wait,
    ).toEqual({
      stepId: "wait",
      state: "cancelled",
      reason: AutomationRunCancelReason.StepRemoved,
    });
  });
});
