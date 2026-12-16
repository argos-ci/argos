import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { AutomationCondition } from "./automation-condition";
import {
  createAutomationGraphInputSchema,
  createAutomationGraphSchema,
  createLinearAutomationGraph,
  getAutomationGraphActions,
  getLinearAutomationRule,
  mapAutomationGraphActions,
  MAX_AUTOMATION_BRANCH_DEPTH,
  MAX_AUTOMATION_BRANCH_PATHS,
  MAX_AUTOMATION_STEPS,
  type AutomationStep,
} from "./automation-graph";

const GraphSchema = createAutomationGraphSchema(z.string());

const trigger = {
  events: ["build.completed" as const],
  when: { match: "all" as const, conditions: [] },
};

function action(id: string): AutomationStep<string> {
  return { id, type: "action", action: id };
}

const releaseBranch = {
  glob: { type: "build-branch" as const, value: "release/*" },
};

function branch(
  id: string,
  paths: AutomationStep<string>[][],
  options: {
    otherwise?: AutomationStep<string>[];
    name?: string;
    conditions?: AutomationCondition[];
  } = {},
): AutomationStep<string> {
  return {
    id,
    type: "branch",
    paths: paths.map((steps, index) => ({
      id: `${id}-path-${index}`,
      name: options.name ?? `Path ${index}`,
      when: { match: "any", conditions: options.conditions ?? [releaseBranch] },
      steps,
    })),
    otherwise: { id: `${id}-otherwise`, steps: options.otherwise ?? [] },
  };
}

function nestBranches(depth: number): AutomationStep<string>[] {
  let steps = [action("leaf")];
  for (let level = 0; level < depth; level++) {
    steps = [branch(`branch-${level}`, [steps])];
  }
  return steps;
}

function getIssues(steps: AutomationStep<string>[]) {
  const result = GraphSchema.safeParse({ version: 1, trigger, steps });
  return result.success
    ? []
    : result.error.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.join("."),
      }));
}

describe("createAutomationGraphSchema", () => {
  it.each([
    ["one action", [action("a")]],
    ["actions in sequence", [action("a"), action("b")]],
    ["an action in a branch path", [branch("b", [[action("a")]])]],
    [
      "an action in otherwise",
      [branch("b", [[]], { otherwise: [action("a")] })],
    ],
    ["actions before a branch", [action("a"), branch("b", [[action("c")]])]],
    ["branches nested to the limit", nestBranches(MAX_AUTOMATION_BRANCH_DEPTH)],
    ["no step, as a rule from before graphs can have", []],
    ["a branch without any action", [branch("b", [[]])]],
  ])("accepts %s", (_name, steps) => {
    expect(getIssues(steps)).toEqual([]);
  });

  it.each([
    [
      "a step after a branch",
      [branch("b", [[action("a")]]), action("c")],
      [
        {
          message:
            "Nothing can come after paths. Add the steps to one of them.",
          path: "steps.0",
        },
      ],
    ],
    [
      "two steps with the same id",
      [action("a"), action("a")],
      [{ message: "Duplicate id", path: "steps.1.id" }],
    ],
    [
      "a path reusing a step id",
      [action("b-path-0"), branch("b", [[action("a")]])],
      [{ message: "Duplicate id", path: "steps.1.paths.0.id" }],
    ],
    [
      "branches nested too deep",
      nestBranches(MAX_AUTOMATION_BRANCH_DEPTH + 1),
      [
        {
          message: `Paths can nest ${MAX_AUTOMATION_BRANCH_DEPTH} levels deep at most`,
          path: "steps.0.paths.0.steps.0.paths.0.steps.0.paths.0.steps.0.paths.0.steps.0.paths.0.steps.0",
        },
      ],
    ],
    [
      "a branch path without a name",
      [branch("b", [[action("a")]], { name: "" })],
      [{ message: "Name this path", path: "steps.0.paths.0.name" }],
    ],
    [
      "too many paths in a branch",
      [
        branch(
          "b",
          Array.from({ length: MAX_AUTOMATION_BRANCH_PATHS + 1 }, () => []),
        ),
      ],
      [
        {
          message: `Add ${MAX_AUTOMATION_BRANCH_PATHS} paths at most. Remove one.`,
          path: "steps.0.paths",
        },
      ],
    ],
    [
      "too many steps",
      Array.from({ length: MAX_AUTOMATION_STEPS + 1 }, (_, index) =>
        action(`a${index}`),
      ),
      [
        {
          message: `An automation has ${MAX_AUTOMATION_STEPS} steps at most`,
          path: "steps",
        },
      ],
    ],
  ])("rejects %s", (_name, steps, issues) => {
    expect(getIssues(steps)).toEqual(issues);
  });
});

describe("createLinearAutomationGraph", () => {
  it("runs the actions one after the other when every condition matches", () => {
    expect(
      createLinearAutomationGraph({
        events: ["build.reviewed"],
        conditions: [{ type: "build-name", value: "default" }],
        actions: ["slack", "teams"],
      }),
    ).toEqual({
      version: 1,
      trigger: {
        events: ["build.reviewed"],
        when: {
          match: "all",
          conditions: [{ type: "build-name", value: "default" }],
        },
      },
      steps: [
        { id: "action-1", type: "action", action: "slack" },
        { id: "action-2", type: "action", action: "teams" },
      ],
    });
  });
});

describe("getLinearAutomationRule", () => {
  const rule = {
    events: ["build.completed" as const],
    conditions: [{ type: "build-name" as const, value: "default" }],
    actions: ["slack", "teams"],
  };

  it("reads back the rule a linear graph was created from", () => {
    expect(getLinearAutomationRule(createLinearAutomationGraph(rule))).toEqual(
      rule,
    );
  });

  it.each([
    [
      "a graph that branches",
      { version: 1 as const, trigger, steps: [branch("b", [[action("a")]])] },
    ],
    [
      "a trigger matching any of several conditions",
      {
        version: 1 as const,
        trigger: {
          ...trigger,
          when: {
            match: "any" as const,
            conditions: rule.conditions.concat(rule.conditions),
          },
        },
        steps: [action("a")],
      },
    ],
  ])("has none for %s", (_name, graph) => {
    expect(getLinearAutomationRule(graph)).toBeNull();
  });

  it.each([0, 1])("reads any of %i conditions as all of them", (count) => {
    const conditions = rule.conditions.slice(0, count);
    expect(
      getLinearAutomationRule({
        version: 1,
        trigger: { ...trigger, when: { match: "any", conditions } },
        steps: [action("a")],
      }),
    ).toEqual({ events: trigger.events, conditions, actions: ["a"] });
  });
});

describe("getAutomationGraphActions", () => {
  it("lists the actions of every path in order", () => {
    expect(
      getAutomationGraphActions({
        version: 1,
        trigger,
        steps: [
          action("a"),
          branch(
            "b",
            [[action("c")], [action("d"), branch("e", [[action("f")]])]],
            {
              otherwise: [action("g")],
            },
          ),
        ],
      }),
    ).toEqual(["a", "c", "d", "f", "g"]);
  });
});

describe("createAutomationGraphInputSchema", () => {
  // An action named "email" sends an email, any other posts in Slack.
  const InputSchema = createAutomationGraphInputSchema(
    z.string().transform((id) => ({
      type:
        id === "email" ? ("sendEmail" as const) : ("sendSlackMessage" as const),
    })),
  );
  const approved: AutomationCondition = {
    type: "review-state",
    value: "approved",
  };
  const reviewMessage =
    "Review conditions need Build Reviewed as the trigger's only event";

  it.each([
    [
      "no event",
      { version: 1, trigger: { ...trigger, events: [] }, steps: [action("a")] },
      [{ message: "Select at least one event", path: "trigger.events" }],
    ],
    [
      "more conditions than a group holds",
      {
        version: 1,
        trigger: {
          ...trigger,
          when: {
            match: "any",
            conditions: Array.from({ length: 21 }, () => ({
              type: "build-name",
              value: "default",
            })),
          },
        },
        steps: [action("a")],
      },
      [
        {
          message: "Add 20 conditions at most. Remove one.",
          path: "trigger.when.conditions",
        },
      ],
    ],
    [
      "a branch pattern longer than a branch name",
      {
        version: 1,
        trigger: {
          ...trigger,
          when: {
            match: "all",
            conditions: [
              { glob: { type: "build-branch", value: "{a,b}".repeat(52) } },
            ],
          },
        },
        steps: [action("a")],
      },
      [
        {
          message: "Must be 255 characters or less",
          path: "trigger.when.conditions.0.glob.value",
        },
      ],
    ],
    [
      "no action on any path",
      { version: 1, trigger, steps: [branch("b", [[]])] },
      [{ message: "Add at least one action", path: "steps" }],
    ],
    [
      "a branch path without a condition, nested in another",
      {
        version: 1,
        trigger,
        steps: [
          branch("outer", [
            [branch("inner", [[action("a")]], { conditions: [] })],
          ]),
        ],
      },
      [
        {
          message: "Add a condition",
          path: "steps.0.paths.0.steps.0.paths.0.when.conditions",
        },
      ],
    ],
    [
      "a review condition when the trigger has an event without a review",
      {
        version: 1,
        trigger: {
          events: ["build.completed", "build.reviewed"],
          when: { match: "all", conditions: [approved] },
        },
        steps: [action("a")],
      },
      [{ message: reviewMessage, path: "trigger.when.conditions" }],
    ],
    [
      "a negated review condition on a branch path",
      {
        version: 1,
        trigger,
        steps: [
          branch("b", [[action("a")]], {
            conditions: [{ not: { type: "review-by", value: "argos" } }],
          }),
        ],
      },
      [{ message: reviewMessage, path: "steps.0.paths.0.when.conditions" }],
    ],
    [
      "a test name condition when the trigger has a build event",
      {
        version: 1,
        trigger: {
          events: ["build.completed", "test.regressed"],
          when: {
            match: "all",
            conditions: [{ type: "test-name", value: "checkout/*" }],
          },
        },
        steps: [action("a")],
      },
      [
        {
          message:
            "Visual test name conditions need Visual Test Regressed as the trigger's only event",
          path: "trigger.when.conditions",
        },
      ],
    ],
    [
      "a wait for review followed by a step",
      {
        version: 1,
        trigger,
        steps: [
          {
            id: "wait",
            type: "waitForReview",
            timeoutMinutes: 60,
            approved: { id: "approved", steps: [action("a")] },
            rejected: { id: "rejected", steps: [] },
            timedOut: { id: "timed-out", steps: [] },
          },
          action("b"),
        ],
      },
      [
        {
          message:
            "Nothing can follow a Wait for review. Add the steps to its paths.",
          path: "steps.0",
        },
      ],
    ],
    [
      "a wait for review on a trigger with Build Reviewed",
      {
        version: 1,
        trigger: { ...trigger, events: ["build.completed", "build.reviewed"] },
        steps: [
          action("a"),
          {
            id: "wait",
            type: "waitForReview",
            timeoutMinutes: 60,
            approved: { id: "approved", steps: [] },
            rejected: { id: "rejected", steps: [] },
            timedOut: { id: "timed-out", steps: [] },
          },
        ],
      },
      [
        {
          message: "Wait for review doesn't run on Build Reviewed",
          path: "steps.1",
        },
      ],
    ],
    [
      "a delay longer than 30 days",
      {
        version: 1,
        trigger,
        steps: [{ id: "delay", type: "delay", minutes: 43201 }, action("a")],
      },
      [{ message: "Must be 30 days or less", path: "steps.0.minutes" }],
    ],
    [
      "an email on a trigger with Visual Test Regressed",
      {
        version: 1,
        trigger: { ...trigger, events: ["build.completed", "test.regressed"] },
        steps: [branch("b", [[action("a")]], { otherwise: [action("email")] })],
      },
      [
        {
          message: "This action doesn't run on Visual Test Regressed",
          path: "steps.0.otherwise.steps.0.action",
        },
      ],
    ],
  ])("rejects %s", (_name, graph, issues) => {
    const result = InputSchema.safeParse(graph);
    expect(
      result.error?.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.join("."),
      })),
    ).toEqual(issues);
  });

  it("accepts review conditions when the trigger only has Build Reviewed", () => {
    expect(
      InputSchema.safeParse({
        version: 1,
        trigger: {
          events: ["build.reviewed"],
          when: { match: "all", conditions: [approved] },
        },
        steps: [branch("b", [[action("a")]], { conditions: [approved] })],
      }).success,
    ).toBe(true);
  });

  it("accepts a test name condition when the trigger only has Visual Test Regressed", () => {
    expect(
      InputSchema.safeParse({
        version: 1,
        trigger: {
          events: ["test.regressed"],
          when: {
            match: "all",
            conditions: [
              { type: "test-name", value: "checkout/*" },
              { glob: releaseBranch.glob },
            ],
          },
        },
        steps: [action("a")],
      }).success,
    ).toBe(true);
  });

  it("accepts an event and an action in a branch", () => {
    expect(
      InputSchema.safeParse({
        version: 1,
        trigger,
        steps: [branch("b", [[action("a")]])],
      }).success,
    ).toBe(true);
  });
});

describe("mapAutomationGraphActions", () => {
  it("maps the actions of every path, keeping the rest of the graph", async () => {
    const graph = {
      version: 1 as const,
      trigger,
      steps: [
        action("a"),
        branch("b", [[action("c")]], { otherwise: [action("d")] }),
      ],
    };
    const mapped = await mapAutomationGraphActions(graph, async (value) =>
      value.toUpperCase(),
    );
    expect(getAutomationGraphActions(mapped)).toEqual(["A", "C", "D"]);
    expect(mapped.steps.map((step) => step.id)).toEqual(["a", "b"]);
  });
});
