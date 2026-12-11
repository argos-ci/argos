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
  AUTOMATION_EVENT_LABELS,
  AutomationEvents,
  AutomationEventSchema,
  type AutomationEvent,
} from "./automation-event.js";
import {
  AutomationScheduleSchema,
  type AutomationSchedule,
} from "./automation-schedule.js";

export const MAX_AUTOMATION_STEPS = 50;
export const MAX_AUTOMATION_BRANCH_DEPTH = 5;
export const MAX_AUTOMATION_STEPS_MESSAGE = `An automation has ${MAX_AUTOMATION_STEPS} steps at most`;
export const MAX_AUTOMATION_BRANCH_DEPTH_MESSAGE = `Paths can nest ${MAX_AUTOMATION_BRANCH_DEPTH} levels deep at most`;
export const MAX_AUTOMATION_BRANCH_PATHS = 10;
const MAX_AUTOMATION_WAIT_DAYS = 30;
/** A delay or a review timeout. */
export const MAX_AUTOMATION_WAIT_MINUTES = MAX_AUTOMATION_WAIT_DAYS * 24 * 60;

/** The paths of a Wait for review, in the order the editor shows them. */
export const AUTOMATION_REVIEW_OUTCOMES = [
  "approved",
  "rejected",
  "timedOut",
] as const;

export type AutomationReviewOutcome =
  (typeof AUTOMATION_REVIEW_OUTCOMES)[number];

const AutomationWaitMinutesSchema = z
  .number({ error: "Enter a number" })
  .int({ error: "Enter a whole number" })
  .min(1, { error: "Must be 1 minute or more" })
  .max(MAX_AUTOMATION_WAIT_MINUTES, {
    error: `Must be ${MAX_AUTOMATION_WAIT_DAYS} days or less`,
  });

const AutomationNodeIdSchema = z
  .string()
  .regex(/^[\w-]{1,64}$/, { error: "Invalid id" });

export const MAX_AUTOMATION_CONDITIONS = 20;

export const AutomationConditionGroupSchema = z.object({
  match: z.enum(["all", "any"]),
  conditions: z
    .array(AutomationConditionSchema)
    .max(MAX_AUTOMATION_CONDITIONS, {
      error: `Add ${MAX_AUTOMATION_CONDITIONS} conditions at most. Remove one.`,
    }),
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
  schedule: AutomationScheduleSchema.optional().meta({
    description: "When the rule runs, for the Schedule event only.",
  }),
});

type AutomationTrigger<TCondition = AutomationCondition> = {
  events: AutomationEvent[];
  when: AutomationConditionGroup<TCondition>;
  /** Set for the Schedule event, its only event. */
  schedule?: AutomationSchedule | undefined;
};

/**
 * Why a trigger's schedule doesn't match its events, or null when it does:
 * Schedule runs on a time of its own, so it is the only event of its trigger.
 */
function getTriggerScheduleIssue(
  trigger: AutomationTrigger<unknown>,
): { message: string; path: PropertyKey[] } | null {
  const isScheduled = trigger.events.includes(AutomationEvents.Schedule);
  if (isScheduled && trigger.events.length > 1) {
    return {
      message: "Schedule can't be combined with other events",
      path: ["trigger", "events"],
    };
  }
  if (isScheduled && !trigger.schedule) {
    return { message: "Choose when it runs", path: ["trigger", "schedule"] };
  }
  if (!isScheduled && trigger.schedule) {
    return {
      message: "Only a Schedule trigger runs on a schedule",
      path: ["trigger", "schedule"],
    };
  }
  return null;
}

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

/** A path of steps alone: a branch's Otherwise, an outcome of a review. */
type AutomationStepsPath<TAction, TCondition = AutomationCondition> = {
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
  otherwise: AutomationStepsPath<TAction, TCondition>;
};

/** Holds the run for `minutes`, then goes on with the steps after it. */
export type AutomationDelayStep = {
  id: string;
  type: "delay";
  minutes: number;
};

/**
 * Holds the run until its build is approved or rejected, then takes that
 * path; after `timeoutMinutes` without either, takes `timedOut`. Like a
 * branch, nothing follows it: the steps after it live in its paths.
 */
export type AutomationReviewWaitStep<
  TAction,
  TCondition = AutomationCondition,
> = {
  id: string;
  type: "waitForReview";
  timeoutMinutes: number;
} & Record<AutomationReviewOutcome, AutomationStepsPath<TAction, TCondition>>;

export type AutomationStep<TAction, TCondition = AutomationCondition> =
  | AutomationActionStep<TAction>
  | AutomationBranchStep<TAction, TCondition>
  | AutomationDelayStep
  | AutomationReviewWaitStep<TAction, TCondition>;

/** The paths a step holds, with their place under it. */
export function getAutomationStepPaths<TAction, TCondition>(
  step: AutomationStep<TAction, TCondition>,
): { path: AutomationStepsPath<TAction, TCondition>; at: PropertyKey[] }[] {
  switch (step.type) {
    case "action":
    case "delay":
      return [];
    case "branch":
      return [
        ...step.paths.map((path, index) => ({ path, at: ["paths", index] })),
        { path: step.otherwise, at: ["otherwise"] },
      ];
    case "waitForReview":
      return AUTOMATION_REVIEW_OUTCOMES.map((outcome) => ({
        path: step[outcome],
        at: [outcome],
      }));
  }
}

/** A branch or a Wait for review: nothing follows it, its paths carry on. */
export function checkAutomationStepEndsPath<TAction, TCondition>(
  step: AutomationStep<TAction, TCondition>,
) {
  return getAutomationStepPaths(step).length > 0;
}

/** The step with the steps of each of its paths replaced by what `fn` returns. */
export function mapAutomationStepPaths<TFrom, TTo, TCondition>(
  step: Exclude<AutomationStep<TFrom, TCondition>, AutomationActionStep<TFrom>>,
  fn: (
    path: AutomationStepsPath<TFrom, TCondition>,
  ) => AutomationStep<TTo, TCondition>[],
): AutomationStep<TTo, TCondition> {
  switch (step.type) {
    case "delay":
      return step;
    case "branch":
      return {
        ...step,
        paths: step.paths.map((path) => ({ ...path, steps: fn(path) })),
        otherwise: { ...step.otherwise, steps: fn(step.otherwise) },
      };
    case "waitForReview":
      return {
        ...step,
        approved: { ...step.approved, steps: fn(step.approved) },
        rejected: { ...step.rejected, steps: fn(step.rejected) },
        timedOut: { ...step.timedOut, steps: fn(step.timedOut) },
      };
  }
}

/**
 * Why a Wait for review can't run on every event of a trigger, or null when
 * it can: a review ends the wait, and only Build Completed has a build that
 * isn't reviewed yet.
 */
function getReviewWaitEventsIssue(events: readonly AutomationEvent[]) {
  const unsupported = events.find(
    (event) => event !== AutomationEvents.BuildCompleted,
  );
  return unsupported
    ? `Wait for review doesn't run on ${AUTOMATION_EVENT_LABELS[unsupported]}`
    : null;
}

export function checkReviewWaitFitsEvents(events: readonly AutomationEvent[]) {
  return getReviewWaitEventsIssue(events) === null;
}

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
      const stepPaths = getAutomationStepPaths(step);
      if (stepPaths.length === 0) {
        return;
      }
      if (index !== steps.length - 1) {
        ctx.addIssue({
          code: "custom",
          message:
            step.type === "branch"
              ? "Nothing can come after paths. Add the steps to one of them."
              : "Nothing can follow a Wait for review. Add the steps to its paths.",
          path: stepPath,
        });
      }
      if (depth === MAX_AUTOMATION_BRANCH_DEPTH) {
        ctx.addIssue({
          code: "custom",
          message: MAX_AUTOMATION_BRANCH_DEPTH_MESSAGE,
          path: stepPath,
        });
      }
      for (const { path: stepsPath, at } of stepPaths) {
        checkId(stepsPath.id, [...stepPath, ...at, "id"]);
        visit(stepsPath.steps, [...stepPath, ...at, "steps"], depth + 1);
      }
    });
  }

  visit(graph.steps, ["steps"], 0);

  if (stepCount > MAX_AUTOMATION_STEPS) {
    ctx.addIssue({
      code: "custom",
      message: MAX_AUTOMATION_STEPS_MESSAGE,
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
    z.discriminatedUnion("type", [
      ActionStepSchema,
      BranchStepSchema,
      DelayStepSchema,
      ReviewWaitStepSchema,
    ]),
  );
  const StepSchema: z.ZodType<AutomationStep<TAction>> = options.stepId
    ? steps.meta({
        id: options.stepId,
        description:
          "An action, a branch splitting into paths, a delay, or a wait for the build's review splitting into its outcomes.",
      })
    : steps;
  const StepsPathSchema = z.object({
    id: AutomationNodeIdSchema,
    steps: z.array(StepSchema),
  });
  const DelayStepSchema = z.object({
    id: AutomationNodeIdSchema,
    type: z.literal("delay"),
    minutes: AutomationWaitMinutesSchema.meta({
      description: "How long to wait before the steps after it.",
    }),
  });
  const ReviewWaitStepSchema = z.object({
    id: AutomationNodeIdSchema,
    type: z.literal("waitForReview"),
    timeoutMinutes: AutomationWaitMinutesSchema.meta({
      description: "How long to wait for an approval or a rejection.",
    }),
    approved: StepsPathSchema,
    rejected: StepsPathSchema,
    timedOut: StepsPathSchema,
  });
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
        error: `Add ${MAX_AUTOMATION_BRANCH_PATHS} paths at most. Remove one.`,
      }),
    otherwise: StepsPathSchema,
  });
  return z
    .object({
      version: z.literal(1),
      trigger: AutomationTriggerSchema,
      steps: z.array(StepSchema),
    })
    .superRefine(checkAutomationGraph);
}

/** Every step of a graph, on all its paths, in order, with its place. */
export function getAutomationStepsAt<TAction, TCondition>(
  steps: AutomationStep<TAction, TCondition>[],
  path: PropertyKey[] = ["steps"],
): { step: AutomationStep<TAction, TCondition>; at: PropertyKey[] }[] {
  return steps.flatMap((step, index) => {
    const at = [...path, index];
    return [
      { step, at },
      ...getAutomationStepPaths(step).flatMap((stepPath) =>
        getAutomationStepsAt(stepPath.path.steps, [
          ...at,
          ...stepPath.at,
          "steps",
        ]),
      ),
    ];
  });
}

/** Every branch path of a graph, with its place in the graph. */
function getAutomationBranchPaths<TAction>(
  steps: AutomationStep<TAction>[],
): { path: AutomationBranchPath<TAction>; at: PropertyKey[] }[] {
  return getAutomationStepsAt(steps).flatMap(({ step, at }) =>
    step.type === "branch"
      ? step.paths.map((path, index) => ({ path, at: [...at, "paths", index] }))
      : [],
  );
}

/** Every action step of a graph, with its place in the graph. */
function getAutomationActionSteps<TAction, TCondition>(
  steps: AutomationStep<TAction, TCondition>[],
): { action: TAction; at: PropertyKey[] }[] {
  return getAutomationStepsAt(steps).flatMap(({ step, at }) =>
    step.type === "action"
      ? [{ action: step.action, at: [...at, "action"] }]
      : [],
  );
}

/**
 * Marks the issue saying the trigger's events can't test a group's
 * conditions: it is about the trigger, which a form of the conditions alone
 * knows nothing of.
 */
const EVENTS_ISSUE_PARAMS = { isEventsIssue: true };

/** Whether an issue says the trigger's events can't test the conditions. */
export function checkIsConditionsEventsIssue(issue: z.core.$ZodIssue) {
  return issue.code === "custom" && issue.params?.["isEventsIssue"] === true;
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
    const scheduleIssue = getTriggerScheduleIssue(graph.trigger);
    if (scheduleIssue) {
      ctx.addIssue({ code: "custom", ...scheduleIssue });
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
            params: EVENTS_ISSUE_PARAMS,
          });
        }
      }
      for (const { action, at } of actionSteps) {
        const message = getActionEventsIssue(action.type, graph.trigger.events);
        if (message) {
          ctx.addIssue({ code: "custom", message, path: at });
        }
      }
      const reviewWaitIssue = getReviewWaitEventsIssue(graph.trigger.events);
      if (reviewWaitIssue) {
        for (const { step, at } of getAutomationStepsAt(graph.steps)) {
          if (step.type === "waitForReview") {
            ctx.addIssue({
              code: "custom",
              message: reviewWaitIssue,
              path: at,
            });
          }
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
 * The linear rule a graph describes, or null when it branches, waits, runs on
 * a schedule or matches any of several conditions. Any of one condition, or of
 * none, is all of them.
 */
export function getLinearAutomationRule<TAction>(
  graph: AutomationGraph<TAction>,
): LinearAutomationRule<TAction> | null {
  const { when, schedule } = graph.trigger;
  if (schedule || (when.match !== "all" && when.conditions.length > 1)) {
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
export function getAutomationGraphActions<TAction, TCondition>(
  graph: AutomationGraph<TAction, TCondition>,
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
  const mapped = new Map<AutomationActionStep<TFrom>, { action: TTo }>();
  for (const { step } of getAutomationStepsAt(graph.steps)) {
    if (step.type === "action") {
      mapped.set(step, { action: await fn(step.action) });
    }
  }
  function mapSteps(steps: AutomationStep<TFrom>[]): AutomationStep<TTo>[] {
    return steps.map((step) => {
      if (step.type !== "action") {
        return mapAutomationStepPaths(step, (path) => mapSteps(path.steps));
      }
      const entry = mapped.get(step);
      if (!entry) {
        throw new Error("An action step of the graph was not mapped");
      }
      return { ...step, action: entry.action };
    });
  }
  return { ...graph, steps: mapSteps(graph.steps) };
}
