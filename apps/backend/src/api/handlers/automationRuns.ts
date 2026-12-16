import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import {
  AUTOMATION_ACTION_RUN_STATUSES,
  AUTOMATION_RUN_STATUSES,
  getAutomationActionRunStatus,
  getAutomationRunStatus,
} from "@/automation/run-status";
import {
  AUTOMATION_RUN_CANCEL_REASONS,
  AutomationActionRun,
  AutomationRun,
  Build,
} from "@/database/models";
import { getAutomationRuleForAdmin } from "@/database/services/automation-rule";

import { getProjectForAuth } from "../auth/project";
import { AutomationEvent } from "../schema/primitives/automation";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";
import { RulePathSchema } from "./automationRules";

const AutomationActionRunSchema = z
  .object({
    id: z.string(),
    stepId: z.string().nullable().meta({
      description:
        "The `id` of the action step in the rule's `graph`. Null for a run from before runs recorded it.",
    }),
    action: z.string().meta({
      description: "The action's `type`, such as `sendSlackMessage`.",
    }),
    status: z.enum(AUTOMATION_ACTION_RUN_STATUSES).meta({
      description:
        "`pending` and `progress` until it ends, then `success`, or `failed` with a `failureReason`. `error`: Argos couldn't run it. `aborted`: it was stopped before it ran.",
    }),
    failureReason: z.string().nullable().meta({
      description:
        "Why it failed, such as a channel that was archived or recipients who all left the project. Null unless it failed.",
    }),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({
    description: "An action a run of a rule ran.",
    id: "AutomationActionRun",
  });

const AutomationRunSchema = z
  .object({
    id: z.string(),
    event: AutomationEvent,
    status: z.enum(AUTOMATION_RUN_STATUSES).meta({
      description:
        "`running` while an action runs. `waiting` at a delay or a Wait for review, until `waitUntil` at the latest. `success` once every action succeeded, `failed` when one didn't. `cancelled` when its wait stopped for good, as `cancelReason` says. `skipped` for a scheduled run with no activity to send.",
    }),
    buildNumber: z.int().nullable().meta({
      description:
        "The build the run is about: the build that completed or was reviewed, or the reference build that caught the snapshot test regressing. Null on a schedule, or once the build is deleted.",
    }),
    visitedNodeIds: z.array(z.string()).nullable().meta({
      description:
        "The ids of the steps and paths of the rule's `graph` the run went through, in order. Null for a run from before runs recorded it.",
    }),
    waitStepId: z.string().nullable().meta({
      description:
        "The delay or Wait for review step the run waits at, or was cancelled at.",
    }),
    waitUntil: z.iso.datetime().nullable().meta({
      description: "When a waiting run goes on at the latest.",
    }),
    cancelReason: z.enum(AUTOMATION_RUN_CANCEL_REASONS).nullable().meta({
      description:
        "Why its wait stopped. `replaced`: a newer build of the pull request replaced its build. `ruleDeactivated`: the rule was deactivated. `stepRemoved`: the rule was edited and no longer has the step it waited at. `sourceGone`: its build or review was deleted, or its snapshot test is no longer regressed.",
    }),
    actionRuns: z.array(AutomationActionRunSchema).meta({
      description: "The actions it ran, in order.",
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({
    description:
      "A run of an automation rule: the path it took through the rule's graph and what each action did.",
    id: "AutomationRun",
  });

function toISOString(date: string | null | undefined): string | null {
  return date ? new Date(date).toISOString() : null;
}

function serializeActionRun(
  actionRun: AutomationActionRun,
): z.infer<typeof AutomationActionRunSchema> {
  return {
    id: actionRun.id,
    stepId: actionRun.stepId,
    action: actionRun.action,
    status: getAutomationActionRunStatus(actionRun),
    failureReason: actionRun.failureReason,
    completedAt: toISOString(actionRun.completedAt),
    createdAt: new Date(actionRun.createdAt).toISOString(),
  };
}

async function serializeAutomationRuns(
  runs: AutomationRun[],
): Promise<z.infer<typeof AutomationRunSchema>[]> {
  const buildIds = [...new Set(runs.flatMap((run) => run.buildId ?? []))];
  const [actionRuns, builds] = await Promise.all([
    AutomationActionRun.query()
      .whereIn(
        "automationRunId",
        runs.map((run) => run.id),
      )
      .orderBy("id"),
    Build.query().findByIds(buildIds).select("id", "number"),
  ]);
  const buildNumbers = new Map(builds.map((build) => [build.id, build.number]));
  return runs.map((run) => {
    const ownActionRuns = actionRuns.filter(
      (actionRun) => actionRun.automationRunId === run.id,
    );
    return {
      id: run.id,
      event: run.event,
      status: getAutomationRunStatus(run, ownActionRuns),
      buildNumber: run.buildId ? (buildNumbers.get(run.buildId) ?? null) : null,
      visitedNodeIds: run.visitedNodeIds,
      waitStepId: run.waitStepId ?? null,
      waitUntil: toISOString(run.waitUntil),
      cancelReason: run.cancelReason ?? null,
      actionRuns: ownActionRuns.map(serializeActionRun),
      createdAt: new Date(run.createdAt).toISOString(),
      updatedAt: new Date(run.updatedAt).toISOString(),
    };
  });
}

export const listAutomationRuleRunsOperation = {
  operationId: "listAutomationRuleRuns",
  summary: "List an automation rule's runs",
  description:
    "List the runs of an automation rule, most recent first: the event that ran it, the steps and paths it went through, where it waits, and what each action did, with the reason of a failure. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:read"]),
  requestParams: { path: RulePathSchema, query: PageParamsSchema },
  responses: {
    "200": {
      description: "The rule's runs",
      content: {
        "application/json": { schema: paginated(AutomationRunSchema) },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const listAutomationRuleRuns: CreateAPIHandler = ({ get }) => {
  get(
    "/projects/{owner}/{project}/automation-rules/{ruleId}/runs",
    async (req, res) => {
      const { page, perPage } = req.ctx.query;
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      const rule = await getAutomationRuleForAdmin({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
      });

      const runs = await AutomationRun.query()
        .where("automationRuleId", rule.id)
        .orderBy("id", "desc")
        .range((page - 1) * perPage, page * perPage - 1);

      res.send({
        results: await serializeAutomationRuns(runs.results),
        pageInfo: { total: runs.total, page, perPage },
      });
    },
  );
};
