import { z } from "zod";

import {
  AutomationConditionSchema,
  type AutomationCondition,
} from "./automation-condition.js";
import {
  AutomationEventSchema,
  type AutomationEvent,
} from "./automation-event.js";

export const MAX_AUTOMATION_STEPS = 50;
export const MAX_AUTOMATION_BRANCH_DEPTH = 5;
const MAX_AUTOMATION_BRANCH_PATHS = 10;

const AutomationNodeIdSchema = z
  .string()
  .regex(/^[\w-]{1,64}$/, { error: "Invalid id" });

const AutomationConditionGroupSchema = z.object({
  match: z.enum(["all", "any"]),
  conditions: z.array(AutomationConditionSchema),
});

export type AutomationConditionGroup = z.output<
  typeof AutomationConditionGroupSchema
>;

const AutomationTriggerSchema = z.object({
  events: z.array(AutomationEventSchema),
  when: AutomationConditionGroupSchema,
});

type AutomationActionStep<TAction> = {
  id: string;
  type: "action";
  action: TAction;
};

type AutomationBranchPath<TAction> = {
  id: string;
  name: string;
  when: AutomationConditionGroup;
  steps: AutomationStep<TAction>[];
};

type AutomationOtherwisePath<TAction> = {
  id: string;
  steps: AutomationStep<TAction>[];
};

/**
 * The first path whose conditions match is taken, otherwise `otherwise`.
 * Paths never merge back: the steps after a branch live in its paths.
 */
type AutomationBranchStep<TAction> = {
  id: string;
  type: "branch";
  paths: AutomationBranchPath<TAction>[];
  otherwise: AutomationOtherwisePath<TAction>;
};

export type AutomationStep<TAction> =
  | AutomationActionStep<TAction>
  | AutomationBranchStep<TAction>;

/**
 * A rule as a tree: a trigger, then steps run in order. `TAction` is the
 * action as stored (its target resolved) or as a client sends it.
 */
export type AutomationGraph<TAction> = {
  version: 1;
  trigger: z.output<typeof AutomationTriggerSchema>;
  steps: AutomationStep<TAction>[];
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
): z.ZodType<AutomationGraph<TAction>> {
  const StepSchema: z.ZodType<AutomationStep<TAction>> = z.lazy(() =>
    z.discriminatedUnion("type", [ActionStepSchema, BranchStepSchema]),
  );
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
          name: z
            .string()
            .min(1, { error: "Required" })
            .max(100, { error: "Must be 100 characters or less" }),
          when: AutomationConditionGroupSchema,
          steps: z.array(StepSchema),
        }),
      )
      .min(1)
      .max(MAX_AUTOMATION_BRANCH_PATHS),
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
 * condition.
 */
export function getLinearAutomationRule<TAction>(
  graph: AutomationGraph<TAction>,
): LinearAutomationRule<TAction> | null {
  if (graph.trigger.when.match !== "all") {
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
  const actions: TAction[] = [];
  function visit(steps: AutomationStep<TAction>[]) {
    for (const step of steps) {
      if (step.type === "action") {
        actions.push(step.action);
      } else {
        step.paths.forEach((path) => visit(path.steps));
        visit(step.otherwise.steps);
      }
    }
  }
  visit(graph.steps);
  return actions;
}
