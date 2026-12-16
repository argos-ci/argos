import { describe, expect, it } from "vitest";

import {
  createEmptyGraph,
  createStep,
  findNode,
  findNodeIdAt,
  findStepSlot,
  getGraphProblems,
  getNewPathName,
  getPathMoveBlocker,
  getStepMoveBlocker,
  insertStep,
  moveNode,
  parseEditorGraph,
  removeStep,
  ROOT_LIST_ID,
  TRIGGER_ID,
  type EditorBranchStep,
  type EditorGraph,
  type EditorStep,
} from "./graph";

function discord(id: string, webhookId = "1"): EditorStep {
  return {
    id,
    type: "action",
    action: { type: "sendDiscordMessage", payload: { webhookId } },
  };
}

function branch(id: string, steps: EditorStep[] = []): EditorStep {
  return {
    id,
    type: "branch",
    paths: [
      {
        id: `${id}-path`,
        name: "Path 1",
        when: { match: "all", conditions: [] },
        steps,
      },
    ],
    otherwise: { id: `${id}-otherwise`, steps: [] },
  };
}

function delay(id: string, minutes = 60): EditorStep {
  return { id, type: "delay", minutes };
}

function reviewWait(id: string, timedOut: EditorStep[] = []): EditorStep {
  return {
    id,
    type: "waitForReview",
    timeoutMinutes: 24 * 60,
    approved: { id: `${id}-approved`, steps: [] },
    rejected: { id: `${id}-rejected`, steps: [] },
    timedOut: { id: `${id}-timed-out`, steps: timedOut },
  };
}

function graphOf(steps: EditorStep[]): EditorGraph {
  return { ...createEmptyGraph(), steps };
}

function ids(steps: EditorStep[]) {
  return steps.map((step) => step.id);
}

describe("insertStep", () => {
  it.each([
    ["at the start", 0, ["new", "a", "b"]],
    ["between steps", 1, ["a", "new", "b"]],
    ["at the end", 2, ["a", "b", "new"]],
  ])("inserts an action %s", (_name, index, expected) => {
    const graph = insertStep(
      graphOf([discord("a"), discord("b")]),
      { listId: ROOT_LIST_ID, index },
      discord("new"),
    );
    expect(ids(graph.steps)).toEqual(expected);
  });

  it("moves the steps after a branch into its first path", () => {
    const graph = insertStep(
      graphOf([discord("a"), discord("b")]),
      { listId: ROOT_LIST_ID, index: 1 },
      createStep("branch"),
    );
    const [, inserted] = graph.steps;
    expect(graph.steps).toHaveLength(2);
    expect(inserted).toMatchObject({
      type: "branch",
      paths: [{ steps: [{ id: "b" }] }],
    });
  });

  it("keeps the steps after a delay below it", () => {
    const graph = insertStep(
      graphOf([discord("a"), discord("b")]),
      { listId: ROOT_LIST_ID, index: 1 },
      delay("wait"),
    );
    expect(ids(graph.steps)).toEqual(["a", "wait", "b"]);
  });

  it("moves the steps after a Wait for review into Approved", () => {
    const graph = insertStep(
      graphOf([discord("a"), discord("b")]),
      { listId: ROOT_LIST_ID, index: 1 },
      createStep("waitForReview"),
    );
    const [, inserted] = graph.steps;
    expect(graph.steps).toHaveLength(2);
    expect(inserted).toMatchObject({
      type: "waitForReview",
      approved: { steps: [{ id: "b" }] },
      rejected: { steps: [] },
      timedOut: { steps: [] },
    });
  });

  it("inserts into a review path by its id", () => {
    const graph = insertStep(
      graphOf([reviewWait("w", [discord("a")])]),
      { listId: "w-timed-out", index: 1 },
      delay("new"),
    );
    expect(graph.steps[0]).toMatchObject({
      timedOut: { steps: [{ id: "a" }, { id: "new" }] },
    });
  });

  it("inserts into a branch path by its id", () => {
    const graph = insertStep(
      graphOf([branch("x")]),
      { listId: "x-path", index: 0 },
      discord("new"),
    );
    expect(findNode(graph, "x-path")).toMatchObject({
      kind: "path",
      path: { steps: [{ id: "new" }] },
    });
  });
});

describe("removeStep", () => {
  it("removes a step wherever it is", () => {
    const graph = graphOf([branch("x", [discord("nested")])]);
    expect(findNode(graph, "nested")).toMatchObject({ kind: "step" });
    expect(findNode(removeStep(graph, "nested"), "nested")).toBeNull();
  });

  it("removes a delay, keeping the steps after it", () => {
    const graph = graphOf([delay("wait"), discord("a")]);
    expect(ids(removeStep(graph, "wait").steps)).toEqual(["a"]);
  });

  it("removes a step from a review path", () => {
    const graph = graphOf([reviewWait("w", [discord("a"), delay("b")])]);
    expect(removeStep(graph, "a").steps[0]).toMatchObject({
      timedOut: { steps: [{ id: "b" }] },
    });
  });

  it("removes a Wait for review with the steps of its paths", () => {
    const graph = graphOf([discord("a"), reviewWait("w", [discord("nested")])]);
    const removed = removeStep(graph, "w");
    expect(ids(removed.steps)).toEqual(["a"]);
    expect(findNode(removed, "nested")).toBeNull();
  });
});

describe("moveNode on a step", () => {
  const graph = graphOf([
    discord("a"),
    delay("b"),
    branch("x", [discord("in-path"), discord("next-in-path")]),
  ]);

  it.each([
    ["up", "b", -1, ["b", "a", "x"]],
    ["down", "a", 1, ["b", "a", "x"]],
  ] as const)("moves a step %s its path", (_name, id, offset, expected) => {
    expect(ids(moveNode(graph, id, offset).steps)).toEqual(expected);
  });

  it("moves a step within a branch path", () => {
    const moved = moveNode(graph, "next-in-path", -1);
    expect(moved.steps[2]).toMatchObject({
      paths: [{ steps: [{ id: "next-in-path" }, { id: "in-path" }] }],
    });
  });

  it.each([
    ["the first step up", "a", -1, "Already first"],
    ["the last step of a path down", "next-in-path", 1, "Already last"],
    ["a step below Paths", "b", 1, "Nothing can go after Paths"],
    ["Paths up", "x", -1, "Nothing can go after Paths"],
    ["Paths down", "x", 1, "Already last"],
    ["a step that can", "a", 1, null],
  ] as const)("says why it can't move %s", (_name, id, offset, expected) => {
    expect(getStepMoveBlocker(graph, id, offset)).toBe(expected);
  });

  it("keeps a step above a Wait for review", () => {
    const withWait = graphOf([discord("a"), reviewWait("w")]);
    expect(getStepMoveBlocker(withWait, "a", 1)).toBe(
      "Nothing can go after Wait for review",
    );
  });
});

describe("moveNode on a path", () => {
  const step: EditorBranchStep = {
    id: "x",
    type: "branch",
    paths: ["one", "two", "three"].map((id) => ({
      id,
      name: id,
      when: { match: "all", conditions: [] },
      steps: [],
    })),
    otherwise: { id: "otherwise", steps: [] },
  };

  it("swaps a path with its neighbour", () => {
    const moved = moveNode(graphOf([step]), "two", 1).steps[0];
    expect(moved).toMatchObject({
      paths: [{ id: "one" }, { id: "three" }, { id: "two" }],
      otherwise: { id: "otherwise" },
    });
  });

  it.each([
    ["the first path left", "one", -1, "Already first"],
    ["the last path right", "three", 1, "Otherwise stays last"],
    ["a path that can", "two", -1, null],
  ] as const)("says why it can't move %s", (_name, id, offset, expected) => {
    expect(getPathMoveBlocker(step, id, offset)).toBe(expected);
  });
});

describe("findStepSlot", () => {
  const graph = graphOf([
    discord("a"),
    branch("x", [discord("in-path"), reviewWait("w", [delay("in-review")])]),
  ]);

  it.each([
    ["a root step", "a", { listId: ROOT_LIST_ID, index: 0 }],
    ["a branch", "x", { listId: ROOT_LIST_ID, index: 1 }],
    ["a step in a path", "in-path", { listId: "x-path", index: 0 }],
    [
      "a step in a review path",
      "in-review",
      { listId: "w-timed-out", index: 0 },
    ],
    ["nothing for a path", "x-path", null],
  ])("finds %s", (_name, id, expected) => {
    expect(findStepSlot(graph, id)).toEqual(expected);
  });
});

describe("parseEditorGraph", () => {
  it("reads a build mode that is not one mode as the other", () => {
    const notCi = { not: { type: "build-mode", value: "ci" } } as const;
    const graph = parseEditorGraph({
      ...createEmptyGraph(),
      trigger: {
        events: ["build.completed"],
        when: { match: "all", conditions: [notCi] },
      },
      steps: [
        {
          id: "x",
          type: "branch",
          paths: [
            {
              id: "x-path",
              name: "Path 1",
              when: {
                match: "any",
                conditions: [
                  { not: { type: "build-mode", value: "monitoring" } },
                  { not: { type: "build-name", value: "storybook" } },
                ],
              },
              steps: [],
            },
          ],
          otherwise: { id: "x-otherwise", steps: [] },
        },
      ],
    });
    expect(graph.trigger.when.conditions).toEqual([
      { type: "build-mode", value: "monitoring" },
    ]);
    const [step] = graph.steps;
    expect(step?.type === "branch" && step.paths[0]?.when).toEqual({
      match: "any",
      conditions: [
        { type: "build-mode", value: "ci" },
        { not: { type: "build-name", value: "storybook" } },
      ],
    });
  });
});

describe("findNodeIdAt", () => {
  const graph = graphOf([branch("x", [reviewWait("w", [discord("a")])])]);
  const review = ["steps", 0, "paths", 0, "steps", 0];

  it.each([
    ["a branch path", ["steps", 0, "paths", 0, "name"], "x-path"],
    ["a step in a review path", [...review, "timedOut", "steps", 0], "a"],
    ["a review path, to its step", [...review, "timedOut", "id"], "w"],
    ["Otherwise, to its branch", ["steps", 0, "otherwise", "id"], "x"],
  ])("finds the node of %s", (_name, path, expected) => {
    expect(findNodeIdAt(graph, path)).toBe(expected);
  });
});

describe("getNewPathName", () => {
  function paths(...names: string[]) {
    return names.map((name) => ({
      id: name,
      name,
      when: { match: "all" as const, conditions: [] },
      steps: [],
    }));
  }

  it.each([
    ["follows the paths", paths("Path 1"), "Path 2"],
    ["counts renamed paths", paths("Release", "Main"), "Path 3"],
    ["skips a number left by a removed path", paths("Path 2"), "Path 3"],
  ])("%s", (_name, branchPaths, expected) => {
    expect(getNewPathName(branchPaths)).toBe(expected);
  });
});

describe("getGraphProblems", () => {
  const names = {
    channels: { "1": "releases" },
    members: { ada: "Ada" },
    webhooks: { hook: "hooks.acme.dev/argos" },
  };
  const callWebhook = (id: string, webhookId: string): EditorStep => ({
    id,
    type: "action",
    action: { type: "callWebhook", payload: { webhookId } },
  });

  it("has none for a complete graph", () => {
    expect(getGraphProblems(graphOf([discord("a")]), names)).toEqual({
      nodes: new Map(),
      panels: new Map(),
      graph: null,
    });
  });

  it("lists in a panel only what none of its fields shows", () => {
    const empty = createEmptyGraph();
    const graph: EditorGraph = {
      ...empty,
      trigger: { ...empty.trigger, events: ["build.reviewed"] },
      steps: [
        discord("a", ""),
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "tests",
              name: "Checkout tests",
              when: {
                match: "all",
                conditions: [{ type: "test-name", value: "checkout/*" }],
              },
              steps: [reviewWait("wait")],
            },
            {
              id: "empty",
              name: "",
              when: { match: "all", conditions: [] },
              steps: [],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    };
    const problems = getGraphProblems(graph, names);
    expect(problems.nodes.get("tests")).toBe(
      "Needs Visual Test Regressed only",
    );
    expect(problems.panels).toEqual(
      new Map([
        [
          "tests",
          [
            "Visual test name conditions need Visual Test Regressed as the trigger's only event",
          ],
        ],
        ["wait", ["Wait for review doesn't run on Build Reviewed"]],
      ]),
    );
  });

  it("puts each problem on the node to fix", () => {
    const graph: EditorGraph = {
      version: 1,
      trigger: {
        events: [],
        when: { match: "all", conditions: [] },
      },
      steps: [
        discord("a", ""),
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "path",
              name: "Changes",
              when: {
                match: "all",
                conditions: [{ type: "build-conclusion", value: null }],
              },
              steps: [],
            },
            {
              id: "no-condition",
              name: "Everything else",
              when: { match: "all", conditions: [] },
              steps: [
                discord("deleted", "2"),
                callWebhook("gone", "unknown"),
                {
                  id: "left",
                  type: "action",
                  action: {
                    type: "requestReview",
                    payload: { userIds: ["ada", "grace"] },
                  },
                },
                {
                  id: "no-recipient",
                  type: "action",
                  action: {
                    type: "sendEmail",
                    payload: { userIds: [], note: "" },
                  },
                },
                {
                  id: "recipient-left",
                  type: "action",
                  action: {
                    type: "sendEmail",
                    payload: { userIds: ["grace"], note: "" },
                  },
                },
              ],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    };
    expect(getGraphProblems(graph, names).nodes).toEqual(
      new Map([
        [TRIGGER_ID, "Select at least one event"],
        ["a", "Choose a channel"],
        ["path", "Complete the conditions"],
        ["no-condition", "Add a condition"],
        ["deleted", "Channel deleted"],
        ["gone", "Webhook deleted"],
        ["left", "A reviewer left the project"],
        ["no-recipient", "Choose a recipient"],
        ["recipient-left", "A recipient left the project"],
      ]),
    );
  });

  it("leaves webhooks the viewer can't see alone", () => {
    const graph = graphOf([callWebhook("a", "hook"), callWebhook("b", "x")]);
    expect(getGraphProblems(graph, { ...names, webhooks: null }).nodes).toEqual(
      new Map(),
    );
  });

  it("reports an email on a step when the trigger listens to Visual Test Regressed", () => {
    const empty = createEmptyGraph();
    const graph: EditorGraph = {
      ...empty,
      trigger: { ...empty.trigger, events: ["test.regressed"] },
      steps: [
        discord("post"),
        {
          id: "email",
          type: "action",
          action: {
            type: "sendEmail",
            payload: { userIds: ["ada"], emails: [], note: "" },
          },
        },
      ],
    };
    expect(getGraphProblems(graph, names).nodes).toEqual(
      new Map([["email", "Doesn't run on Visual Test Regressed"]]),
    );
  });

  it("puts a problem on the step to fix inside a review path", () => {
    const graph = graphOf([
      reviewWait("wait", [discord("post", ""), delay("later")]),
    ]);
    expect(getGraphProblems(graph, names).nodes).toEqual(
      new Map([["post", "Choose a channel"]]),
    );
  });

  it("reports a Wait for review on another event, and a delay too long", () => {
    const empty = createEmptyGraph();
    const graph: EditorGraph = {
      ...empty,
      trigger: { ...empty.trigger, events: ["build.reviewed"] },
      steps: [delay("delay", 31 * 24 * 60), reviewWait("wait", [discord("a")])],
    };
    expect(getGraphProblems(graph, names).nodes).toEqual(
      new Map([
        ["delay", "Must be 30 days or less"],
        ["wait", "Needs Build Completed only"],
      ]),
    );
  });

  it("marks a branch on a schedule, and the conditions of its paths", () => {
    const graph: EditorGraph = {
      ...createEmptyGraph(),
      trigger: {
        events: ["schedule"],
        when: { match: "all", conditions: [] },
        schedule: {
          frequency: "daily",
          day: "monday",
          time: "09:00",
          timeZone: "Europe/Paris",
        },
      },
      steps: [
        {
          id: "x",
          type: "branch",
          paths: [
            {
              id: "x-path",
              name: "Release",
              when: {
                match: "all",
                conditions: [{ type: "build-branch", value: "release/*" }],
              },
              steps: [discord("a")],
            },
          ],
          otherwise: { id: "x-otherwise", steps: [] },
        },
      ],
    };
    const problems = getGraphProblems(graph, names);
    expect(problems.nodes).toEqual(
      new Map([
        ["x", "Doesn't run on a schedule"],
        ["x-path", "No conditions on a schedule"],
      ]),
    );
    expect(problems.panels.get("x")).toEqual([
      "Paths don't run on a schedule, which has no build to test.",
    ]);
  });

  it("reports a graph without any action as a whole", () => {
    expect(getGraphProblems(graphOf([]), names).graph).toBe(
      "Add at least one action",
    );
  });
});
