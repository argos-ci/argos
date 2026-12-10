import { z } from "zod";

import {
  getActionEventsIssue,
  type AutomationActionType,
} from "./automation-action.js";
import {
  AutomationConditionSchema,
  getBuildCondition,
  getConditionEventsIssue,
  type AutomationCondition,
} from "./automation-condition.js";
import {
  AutomationEventSchema,
  type AutomationEvent,
} from "./automation-event.js";

export const MAX_AUTOMATION_STEPS = 50;
export const MAX_AUTOMATION_BRANCH_DEPTH = 5;
export const MAX_AUTOMATION_BRANCH_PATHS = 10;

const AutomationNodeIdSchema = z
  .string()
  .regex(/^[\w-]{1,64}$/, { error: "Invalid id" });

export const AutomationConditionGroupSchema = z.object({
  match: z.enum(["all", "any"]),
  conditions: z.array(AutomationConditionSchema),
});

/**
 * `TCondition` is a condition as stored, or as a form holds it while its
 * value is still empty.
 */
export type AutomationConditionGroup<TCondition = AutomationCondition> = {
  match: "all" | "any";
  conditions: TCondition[];
};

/**
 * The conditions of a branch path a person submits. A path without any would
 * take every build, leaving the paths after it and Otherwise unreachable.
 */
export const AutomationBranchPathConditionGroupInputSchema =
  AutomationConditionGroupSchema.extend({
    conditions: z
      .array(AutomationConditionSchema)
      .min(1, { error: "Add a condition" }),
  });

export const AutomationBranchPathNameSchema = z
  .string()
  .min(1, { error: "Name this path" })
  .max(100, { error: "Must be 100 characters or less" });

/** The events of a trigger a person submits: a stored one may have none. */
export const AutomationEventsInputSchema = z
  .array(AutomationEventSchema)
  .min(1, { error: "Select at least one event" });

const AutomationTriggerSchema = z.object({
  events: z.array(AutomationEventSchema),
  when: AutomationConditionGroupSchema,
});

type AutomationTrigger<TCondition = AutomationCondition> = {
  events: AutomationEvent[];
  when: AutomationConditionGroup<TCondition>;
};

type AutomationActionStep<TAction> = {
  id: string;
  type: "action";
  action: TAction;
};

export type AutomationBranchPath<TAction, TCondition = AutomationCondition> = {
  id: string;
  name: string;
  when: AutomationConditionGroup<TCondition>;
  steps: AutomationStep<TAction, TCondition>[];
};

type AutomationOtherwisePath<TAction, TCondition = AutomationCondition> = {
  id: string;
  steps: AutomationStep<TAction, TCondition>[];
};

/**
 * The first path whose conditions match is taken, otherwise `otherwise`.
 * Paths never merge back: the steps after a branch live in its paths.
 */
export type AutomationBranchStep<TAction, TCondition = AutomationCondition> = {
  id: string;
  type: "branch";
  paths: AutomationBranchPath<TAction, TCondition>[];
  otherwise: AutomationOtherwisePath<TAction, TCondition>;
};

export type AutomationStep<TAction, TCondition = AutomationCondition> =
  | AutomationActionStep<TAction>
  | AutomationBranchStep<TAction, TCondition>;

/**
 * A rule as a tree: a trigger, then steps run in order. `TAction` is the
 * action as stored (its target resolved) or as a client sends it.
 */
export type AutomationGraph<TAction, TCondition = AutomationCondition> = {
  version: 1;
  trigger: AutomationTrigger<TCondition>;
  steps: AutomationStep<TAction, TCondition>[];
};

function checkAutomationGraph<TAction>(
  graph: AutomationGraph<TAction>,
  ctx: z.RefinementCtx,
) {
  const ids = new Set<string>();
  let stepCount = 0;

  function checkId(id: string, path: PropertyKey[]) {
    if (ids.has(id)) {
      ctx.addIssue({ code: "custom", message: "Duplicate id", path });
    }
    ids.add(id);
  }

  function visit(
    steps: AutomationStep<TAction>[],
    path: PropertyKey[],
    depth: number,
  ) {
    steps.forEach((step, index) => {
      const stepPath = [...path, index];
      stepCount++;
      checkId(step.id, [...stepPath, "id"]);
      switch (step.type) {
        case "action": {
          return;
        }
        case "branch": {
          if (index !== steps.length - 1) {
            ctx.addIssue({
              code: "custom",
              message:
                "Nothing can follow a branch. Add the steps to its paths.",
              path: stepPath,
            });
          }
          if (depth === MAX_AUTOMATION_BRANCH_DEPTH) {
            ctx.addIssue({
              code: "custom",
              message: `Branches can nest ${MAX_AUTOMATION_BRANCH_DEPTH} levels deep at most`,
              path: stepPath,
            });
          }
          step.paths.forEach((branchPath, pathIndex) => {
            const branchPathPath = [...stepPath, "paths", pathIndex];
            checkId(branchPath.id, [...branchPathPath, "id"]);
            visit(branchPath.steps, [...branchPathPath, "steps"], depth + 1);
          });
          checkId(step.otherwise.id, [...stepPath, "otherwise", "id"]);
          visit(
            step.otherwise.steps,
            [...stepPath, "otherwise", "steps"],
            depth + 1,
          );
          return;
        }
      }
    });
  }

  visit(graph.steps, ["steps"], 0);

  if (stepCount > MAX_AUTOMATION_STEPS) {
    ctx.addIssue({
      code: "custom",
      message: `An automation has ${MAX_AUTOMATION_STEPS} steps at most`,
      path: ["steps"],
    });
  }
}

/**
 * The schema of a graph whose actions follow `actionSchema`. A graph without
 * events or actions is valid, since a rule from before graphs can be one: the
 * places that take rules as input require them.
 */
export function createAutomationGraphSchema<TAction>(
  actionSchema: z.ZodType<TAction>,
  options: {
    /**
     * Names the step schema, which is recursive, in a document generated
     * from it. Only for one schema per document: an id is registered once.
     */
    stepId?: string;
  } = {},
): z.ZodType<AutomationGraph<TAction>> {
  const steps = z.lazy(() =>
    z.discriminatedUnion("type", [ActionStepSchema, BranchStepSchema]),
  );
  const StepSchema: z.ZodType<AutomationStep<TAction>> = options.stepId
    ? steps.meta({
        id: options.stepId,
        description: "An action, or a branch splitting into paths.",
      })
    : steps;
  const ActionStepSchema = z.object({
    id: AutomationNodeIdSchema,
    type: z.literal("action"),
    action: actionSchema,
  });
  const BranchStepSchema = z.object({
    id: AutomationNodeIdSchema,
    type: z.literal("branch"),
    paths: z
      .array(
        z.object({
          id: AutomationNodeIdSchema,
          name: AutomationBranchPathNameSchema,
          when: AutomationConditionGroupSchema,
          steps: z.array(StepSchema),
        }),
      )
      .min(1, { error: "Add a path" })
      .max(MAX_AUTOMATION_BRANCH_PATHS, {
        error: `A branch has ${MAX_AUTOMATION_BRANCH_PATHS} paths at most. Remove one.`,
      }),
    otherwise: z.object({
      id: AutomationNodeIdSchema,
      steps: z.array(StepSchema),
    }),
  });
  return z
    .object({
      version: z.literal(1),
      trigger: AutomationTriggerSchema,
      steps: z.array(StepSchema),
    })
    .superRefine(checkAutomationGraph);
}

/** Every branch path of a graph, with its place in the graph. */
function getAutomationBranchPaths<TAction>(
  steps: AutomationStep<TAction>[],
  path: PropertyKey[] = ["steps"],
): { path: AutomationBranchPath<TAction>; at: PropertyKey[] }[] {
  return steps.flatMap((step, index) => {
    if (step.type === "action") {
      return [];
    }
    const stepPath = [...path, index];
    return [
      ...step.paths.flatMap((branchPath, pathIndex) => {
        const at = [...stepPath, "paths", pathIndex];
        return [
          { path: branchPath, at },
          ...getAutomationBranchPaths(branchPath.steps, [...at, "steps"]),
        ];
      }),
      ...getAutomationBranchPaths(step.otherwise.steps, [
        ...stepPath,
        "otherwise",
        "steps",
      ]),
    ];
  });
}

/** Every action step of a graph, with its place in the graph. */
function getAutomationActionSteps<TAction>(
  steps: AutomationStep<TAction>[],
  path: PropertyKey[] = ["steps"],
): { action: TAction; at: PropertyKey[] }[] {
  return steps.flatMap((step, index) => {
    const stepPath = [...path, index];
    if (step.type === "action") {
      return [{ action: step.action, at: [...stepPath, "action"] }];
    }
    return [
      ...step.paths.flatMap((branchPath, pathIndex) =>
        getAutomationActionSteps(branchPath.steps, [
          ...stepPath,
          "paths",
          pathIndex,
          "steps",
        ]),
      ),
      ...getAutomationActionSteps(step.otherwise.steps, [
        ...stepPath,
        "otherwise",
        "steps",
      ]),
    ];
  });
}

/**
 * The schema of a graph a person submits: on top of what a stored graph
 * checks, it needs an event, an action, and a condition on each branch path.
 */
export function createAutomationGraphInputSchema<
  TAction extends { type: AutomationActionType },
>(actionSchema: z.ZodType<TAction>) {
  return createAutomationGraphSchema(actionSchema).superRefine((graph, ctx) => {
    const events = AutomationEventsInputSchema.safeParse(graph.trigger.events);
    for (const issue of events.error?.issues ?? []) {
      ctx.addIssue({
        code: "custom",
        message: issue.message,
        path: ["trigger", "events", ...issue.path],
      });
    }
    const branchPaths = getAutomationBranchPaths(graph.steps);
    const actionSteps = getAutomationActionSteps(graph.steps);
    // With no event, the events issue says what to fix.
    if (graph.trigger.events.length > 0) {
      const groups = [
        { when: graph.trigger.when, at: ["trigger", "when"] },
        ...branchPaths.map(({ path, at }) => ({
          when: path.when,
          at: [...at, "when"],
        })),
      ];
      for (const { when, at } of groups) {
        const message = when.conditions
          .map((condition) =>
            getConditionEventsIssue(
              getBuildCondition(condition).type,
              graph.trigger.events,
            ),
          )
          .find((issue) => issue !== null);
        if (message) {
          ctx.addIssue({
            code: "custom",
            message,
            path: [...at, "conditions"],
          });
        }
      }
      for (const { action, at } of actionSteps) {
        const message = getActionEventsIssue(action.type, graph.trigger.events);
        if (message) {
          ctx.addIssue({ code: "custom", message, path: at });
        }
      }
    }
    for (const { path, at } of branchPaths) {
      const when = AutomationBranchPathConditionGroupInputSchema.safeParse(
        path.when,
      );
      for (const issue of when.error?.issues ?? []) {
        ctx.addIssue({
          code: "custom",
          message: issue.message,
          path: [...at, "when", ...issue.path],
        });
      }
    }
    if (actionSteps.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Add at least one action",
        path: ["steps"],
      });
    }
  });
}

/**
 * A rule from before graphs: `actions` run one after the other when `events`
 * happen and every condition matches.
 */
export type LinearAutomationRule<TAction> = {
  events: AutomationEvent[];
  conditions: AutomationCondition[];
  actions: TAction[];
};

export function createLinearAutomationGraph<TAction>(
  rule: LinearAutomationRule<TAction>,
): AutomationGraph<TAction> {
  return {
    version: 1,
    trigger: {
      events: rule.events,
      when: { match: "all", conditions: rule.conditions },
    },
    // The migration that introduced graphs numbers actions the same way.
    steps: rule.actions.map((action, index) => ({
      id: `action-${index + 1}`,
      type: "action",
      action,
    })),
  };
}

/**
 * The linear rule a graph describes, or null when it branches or matches any
 * of several conditions. Any of one condition, or of none, is all of them.
 */
export function getLinearAutomationRule<TAction>(
  graph: AutomationGraph<TAction>,
): LinearAutomationRule<TAction> | null {
  const { when } = graph.trigger;
  if (when.match !== "all" && when.conditions.length > 1) {
    return null;
  }
  const actions: TAction[] = [];
  for (const step of graph.steps) {
    if (step.type !== "action") {
      return null;
    }
    actions.push(step.action);
  }
  return {
    events: graph.trigger.events,
    conditions: graph.trigger.when.conditions,
    actions,
  };
}

/**
 * Every action of a graph, on all its paths, in order.
 */
export function getAutomationGraphActions<TAction>(
  graph: AutomationGraph<TAction>,
): TAction[] {
  return getAutomationActionSteps(graph.steps).map(({ action }) => action);
}

/**
 * The same graph with each action replaced by what `fn` returns. Actions are
 * mapped one at a time, in order.
 */
export async function mapAutomationGraphActions<TFrom, TTo>(
  graph: AutomationGraph<TFrom>,
  fn: (action: TFrom) => Promise<TTo>,
): Promise<AutomationGraph<TTo>> {
  async function mapSteps(
    steps: AutomationStep<TFrom>[],
  ): Promise<AutomationStep<TTo>[]> {
    const mapped: AutomationStep<TTo>[] = [];
    for (const step of steps) {
      if (step.type === "action") {
        mapped.push({ ...step, action: await fn(step.action) });
        continue;
      }
      const paths: AutomationBranchPath<TTo>[] = [];
      for (const path of step.paths) {
        paths.push({ ...path, steps: await mapSteps(path.steps) });
      }
      mapped.push({
        ...step,
        paths,
        otherwise: {
          ...step.otherwise,
          steps: await mapSteps(step.otherwise.steps),
        },
      });
    }
    return mapped;
  }
  return { ...graph, steps: await mapSteps(graph.steps) };
}
