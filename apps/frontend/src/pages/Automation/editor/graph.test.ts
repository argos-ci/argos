import { describe, expect, it } from "vitest";

import {
  createEmptyGraph,
  createStep,
  findNode,
  findStepSlot,
  getGraphProblems,
  getNewPathName,
  insertStep,
  removeStep,
  ROOT_LIST_ID,
  TRIGGER_ID,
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
});

describe("findStepSlot", () => {
  const graph = graphOf([discord("a"), branch("x", [discord("in-path")])]);

  it.each([
    ["a root step", "a", { listId: ROOT_LIST_ID, index: 0 }],
    ["a branch", "x", { listId: ROOT_LIST_ID, index: 1 }],
    ["a step in a path", "in-path", { listId: "x-path", index: 0 }],
    ["nothing for a path", "x-path", null],
  ])("finds %s", (_name, id, expected) => {
    expect(findStepSlot(graph, id)).toEqual(expected);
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
      graph: null,
    });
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

  it("reports an email on a step when the trigger listens to Test Regressed", () => {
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
      new Map([["email", "This action doesn't run on Test Regressed"]]),
    );
  });

  it("reports a graph without any action as a whole", () => {
    expect(getGraphProblems(graphOf([]), names).graph).toBe(
      "Add at least one action",
    );
  });
});
