import { AutomationActionInputSchema } from "@argos/schemas/automation-action";
import { AutomationConditionSchema } from "@argos/schemas/automation-condition";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import {
  createLinearAutomationGraph,
  getLinearAutomationRule,
} from "@argos/schemas/automation-graph";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { getFlatAutomationRule } from "@/automation/graph";
import type { AutomationRule } from "@/database/models";
import {
  createAutomationRule as createRule,
  deactivateAutomationRule as deactivateRule,
  getAutomationRuleForAdmin,
  queryAutomationRules,
  updateAutomationRule as updateRule,
} from "@/database/services/automation-rule";
import { boom } from "@/util/error";

import { ADMIN_PROJECT_ACCESS, getProjectForAuth } from "../auth/project";
import { BooleanQueryParamSchema } from "../schema/primitives/boolean";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  conflict,
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const ProjectPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
});

const RulePathSchema = ProjectPathSchema.extend({
  ruleId: z
    .string()
    .meta({ description: "Identifier of the automation rule." }),
});

const AutomationEvent = AutomationEventSchema.meta({
  description: "An event an automation rule can react to.",
  id: "AutomationEvent",
});

const AutomationCondition = AutomationConditionSchema.meta({
  description:
    "A condition narrowing when a rule fires. Conditions are combined with AND; wrap one in `{ not: … }` to negate it, or `{ glob: … }` to match a branch by pattern.",
  id: "AutomationCondition",
});

const AutomationActionInput = AutomationActionInputSchema.meta({
  description:
    "An action to run. Slack channels are addressed by `slackId` when known, otherwise by `name`; Teams and Discord by the id of a webhook registered on the project's account.",
  id: "AutomationActionInput",
});

const AutomationRuleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    active: z.boolean().meta({
      description:
        "Whether the rule still fires. Deactivated rules keep their run history.",
    }),
    linear: z.boolean().meta({
      description:
        "Whether `events`, `conditions` and `actions` describe the rule exactly: actions run one after the other when every condition matches. `false` for a rule made in Argos that branches or matches any of its conditions: `conditions` then lists the trigger's only, `actions` the actions of every path, and this API cannot replace the rule.",
    }),
    events: z.array(AutomationEvent),
    conditions: z.array(AutomationCondition),
    actions: z
      .array(
        z.object({
          action: z.string(),
          actionPayload: z.record(z.string(), z.unknown()),
        }),
      )
      .meta({
        description:
          "The actions as stored, with their targets already resolved (a Slack channel id, a webhook id).",
      }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({
    description:
      "A rule that runs actions when a build event matches its conditions.",
    id: "AutomationRule",
  });

function serializeAutomationRule(
  rule: AutomationRule,
): z.infer<typeof AutomationRuleSchema> {
  const { events, conditions, actions } = getFlatAutomationRule(rule.graph);
  return {
    id: rule.id,
    name: rule.name,
    active: rule.active,
    linear: getLinearAutomationRule(rule.graph) !== null,
    events,
    conditions,
    actions,
    createdAt: new Date(rule.createdAt).toISOString(),
    updatedAt: new Date(rule.updatedAt).toISOString(),
  };
}

const RuleBodySchema = z.object({
  name: z.string().min(3).max(100),
  events: z.array(AutomationEvent).min(1),
  conditions: z.array(AutomationCondition).default([]),
  actions: z.array(AutomationActionInput).min(1),
});

function getRuleInput(body: z.infer<typeof RuleBodySchema>) {
  return { name: body.name, graph: createLinearAutomationGraph(body) };
}

export const listAutomationRulesOperation = {
  operationId: "listAutomationRules",
  summary: "List a project's automation rules",
  description:
    "List the automation rules of a project, most recent first. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: PageParamsSchema.extend({
      active: BooleanQueryParamSchema.meta({
        description:
          "Restrict to rules that still fire (`true`) or to deactivated ones (`false`). Omit for both.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "List of automation rules",
      content: {
        "application/json": { schema: paginated(AutomationRuleSchema) },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const listAutomationRules: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/automation-rules", async (req, res) => {
    const { page, perPage, active } = req.ctx.query;
    // Rules can name Slack channels and webhooks, so listing them is an
    // administrator's view of the project, not a reader's.
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      ADMIN_PROJECT_ACCESS,
    );

    const rules = await queryAutomationRules({
      projectId: project.id,
      active,
    }).range((page - 1) * perPage, page * perPage - 1);

    res.send({
      results: rules.results.map(serializeAutomationRule),
      pageInfo: { total: rules.total, page, perPage },
    });
  });
};

export const getAutomationRuleOperation = {
  operationId: "getAutomationRule",
  summary: "Get an automation rule",
  description:
    "Retrieve a single automation rule. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:read"]),
  requestParams: { path: RulePathSchema },
  responses: {
    "200": {
      description: "The automation rule",
      content: { "application/json": { schema: AutomationRuleSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getAutomationRule: CreateAPIHandler = ({ get }) => {
  get(
    "/projects/{owner}/{project}/automation-rules/{ruleId}",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      const rule = await getAutomationRuleForAdmin({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
      });

      res.send(serializeAutomationRule(rule));
    },
  );
};

export const createAutomationRuleOperation = {
  operationId: "createAutomationRule",
  summary: "Create an automation rule",
  description:
    "Create an automation rule on a project. Requires administrator access to the project. Action targets must belong to the project's account.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  requestParams: { path: ProjectPathSchema },
  requestBody: {
    required: true,
    content: { "application/json": { schema: RuleBodySchema } },
  },
  responses: {
    "201": {
      description: "The created rule",
      content: { "application/json": { schema: AutomationRuleSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const createAutomationRule: CreateAPIHandler = ({ post }) => {
  post("/projects/{owner}/{project}/automation-rules", async (req, res) => {
    const [project, auth] = await Promise.all([
      getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
      req.ctx.auth(),
    ]);

    // Shared with the GraphQL API — same admin check, same action resolution.
    const rule = await createRule({
      projectId: project.id,
      auth,
      input: getRuleInput(req.ctx.body),
    });

    res.status(201).send(serializeAutomationRule(rule));
  });
};

export const updateAutomationRuleOperation = {
  operationId: "updateAutomationRule",
  summary: "Update an automation rule",
  description:
    "Replace an automation rule's definition. Requires administrator access to the project. The whole definition is replaced, so send the events, conditions and actions you want the rule to end up with. A rule with branches, or matching any condition, is edited in Argos.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  requestParams: { path: RulePathSchema },
  requestBody: {
    required: true,
    content: { "application/json": { schema: RuleBodySchema } },
  },
  responses: {
    "200": {
      description: "The updated rule",
      content: { "application/json": { schema: AutomationRuleSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "409": conflict,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const updateAutomationRule: CreateAPIHandler = ({ put }) => {
  put(
    "/projects/{owner}/{project}/automation-rules/{ruleId}",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      const rule = await updateRule({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
        input: getRuleInput(req.ctx.body),
        // This API describes a rule as one path matching every condition:
        // replacing any other kind through it would drop what it can't say.
        assertReplaceable: (current) => {
          if (!getLinearAutomationRule(current.graph)) {
            throw boom(
              409,
              "This automation rule has branches or matches any condition. Edit it in Argos.",
            );
          }
        },
      });

      res.send(serializeAutomationRule(rule));
    },
  );
};

export const deactivateAutomationRuleOperation = {
  operationId: "deactivateAutomationRule",
  summary: "Deactivate an automation rule",
  description:
    "Stop a rule from firing. Rules are never deleted: a deactivated one keeps its run history, which is what tells you why something fired. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { destructive: true },
  requestParams: { path: RulePathSchema },
  responses: {
    "200": {
      description: "The deactivated rule",
      content: { "application/json": { schema: AutomationRuleSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const deactivateAutomationRule: CreateAPIHandler = ({ post }) => {
  post(
    "/projects/{owner}/{project}/automation-rules/{ruleId}/deactivate",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      const rule = await deactivateRule({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
      });

      res.send(serializeAutomationRule(rule));
    },
  );
};
