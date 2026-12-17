import {
  createLinearAutomationGraph,
  getAutomationGraphActions,
  getLinearAutomationRule,
} from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import type { AutomationRule } from "@/database/models";
import {
  createAutomationRule as createRule,
  createSlackChannelLoader,
  activateAutomationRule as activateRule,
  deactivateAutomationRule as deactivateRule,
  deleteAutomationRule as deleteRule,
  getAutomationGraphInput,
  getAutomationRuleForAdmin,
  queryAutomationRules,
  updateAutomationRule as updateRule,
  type AutomationRuleInput,
} from "@/database/services/automation-rule";
import { boom } from "@/util/error";

import { ADMIN_PROJECT_ACCESS, getProjectForAuth } from "../auth/project";
import {
  AutomationActionInput,
  AutomationCondition,
  AutomationEvent,
  AutomationGraph,
} from "../schema/primitives/automation";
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

export const ProjectPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
});

export const RulePathSchema = ProjectPathSchema.extend({
  ruleId: z
    .string()
    .meta({ description: "Identifier of the automation rule." }),
});

const AutomationRuleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    active: z.boolean().meta({
      description:
        "Whether the rule still runs. A deactivated rule keeps its run history.",
    }),
    linear: z.boolean().meta({
      description:
        "Whether `events`, `conditions` and `actions` describe the rule exactly: the actions run one after the other when every condition matches. `false` for a rule that branches, waits, runs on a schedule or matches any of several conditions: `conditions` then lists the trigger's only, `actions` the actions of every path, and `graph` is the rule. Such a rule is updated with a `graph` only.",
    }),
    graph: AutomationGraph,
    events: z.array(AutomationEvent),
    conditions: z.array(AutomationCondition).meta({
      description:
        "The trigger's conditions. `graph.trigger.when.match` says whether all or any of them must match.",
    }),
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
      "A rule that runs actions when an event matches its conditions, or on a schedule.",
    id: "AutomationRule",
  });

/**
 * A rule as the API returns it. Pass one Slack channel loader for every rule
 * of a response, so their channels load together.
 */
async function serializeAutomationRule(
  rule: AutomationRule,
  slackChannels = createSlackChannelLoader(),
): Promise<z.infer<typeof AutomationRuleSchema>> {
  const linear = getLinearAutomationRule(rule.graph);
  const { events, conditions, actions } = linear ?? {
    events: rule.graph.trigger.events,
    conditions: rule.graph.trigger.when.conditions,
    actions: getAutomationGraphActions(rule.graph),
  };
  return {
    id: rule.id,
    name: rule.name,
    active: rule.active,
    linear: linear !== null,
    graph: await getAutomationGraphInput(rule.graph, slackChannels),
    events,
    conditions,
    actions,
    createdAt: new Date(rule.createdAt).toISOString(),
    updatedAt: new Date(rule.updatedAt).toISOString(),
  };
}

// One object rather than a union of the two forms: the MCP server merges a
// tool's path, query and body into one input object.
const RuleBodySchema = z
  .object({
    name: z.string().min(3).max(100),
    // No description of its own: it would replace the graph's, which says
    // how branches run, where the MCP server inlines the schema.
    graph: AutomationGraph.optional(),
    events: z.array(AutomationEvent).min(1).optional().meta({
      description:
        "With `actions`, for a rule without branches, instead of `graph`.",
    }),
    conditions: z.array(AutomationCondition).optional().meta({
      description: "Conditions that must all match. None by default.",
    }),
    actions: z.array(AutomationActionInput).min(1).optional().meta({
      description: "The actions to run, one after the other.",
    }),
  })
  .superRefine((body, ctx) => {
    if (body.graph) {
      if (body.events || body.conditions || body.actions) {
        ctx.addIssue({
          code: "custom",
          message: "not allowed with `events`, `conditions` or `actions`",
          path: ["graph"],
        });
      }
      return;
    }
    for (const key of ["events", "actions"] as const) {
      if (!body[key]) {
        ctx.addIssue({
          code: "custom",
          message: "required without `graph`",
          path: [key],
        });
      }
    }
  });

type RuleBody = z.infer<typeof RuleBodySchema>;

function getRuleInput(body: RuleBody): AutomationRuleInput {
  const { name, graph, events, conditions = [], actions } = body;
  if (graph) {
    return { name, graph };
  }
  invariant(
    events && actions,
    "A rule body passed validation without a graph or its events and actions",
  );
  return {
    name,
    graph: createLinearAutomationGraph({ events, conditions, actions }),
  };
}

export const listAutomationRulesOperation = {
  operationId: "listAutomationRules",
  summary: "List a project's automation rules",
  description:
    "List the automation rules of a project, most recent first. `listAutomationRuleRuns` tells how each one ran. Requires administrator access to the project.",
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

    const slackChannels = createSlackChannelLoader();
    res.send({
      results: await Promise.all(
        rules.results.map((rule) =>
          serializeAutomationRule(rule, slackChannels),
        ),
      ),
      pageInfo: { total: rules.total, page, perPage },
    });
  });
};

export const getAutomationRuleOperation = {
  operationId: "getAutomationRule",
  summary: "Get an automation rule",
  description:
    "Retrieve a single automation rule, with the `graph` to edit and send back to `updateAutomationRule`. Requires administrator access to the project.",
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

      res.send(await serializeAutomationRule(rule));
    },
  );
};

export const createAutomationRuleOperation = {
  operationId: "createAutomationRule",
  summary: "Create an automation rule",
  description:
    "Create an automation rule on a project, from a `graph`, or from `events`, `conditions` and `actions` for a rule whose actions run one after the other when every condition matches. Requires administrator access to the project. `getAutomationActionTargets` lists what actions can reach, and `testAutomationActions` sends an action once to check it.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { openWorld: true },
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

    res.status(201).send(await serializeAutomationRule(rule));
  });
};

export const updateAutomationRuleOperation = {
  operationId: "updateAutomationRule",
  summary: "Update an automation rule",
  description:
    "Replace an automation rule's definition. Requires administrator access to the project. The whole definition is replaced: send the `graph` the rule should end up with, or its `events`, `conditions` and `actions` for a rule without branches. Edit the `graph` that `getAutomationRule` returns and send it back. A rule that isn't `linear` (it branches, waits, runs on a schedule or matches any of several conditions) is replaced with a `graph` only: sending it `events`, `conditions` and `actions` is a 409. Runs waiting at a delay or a Wait for review go on with the new graph, and stop if it no longer has their step.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { openWorld: true },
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
        // `events`, `conditions` and `actions` describe one path matching
        // every condition: replacing any other kind with them would drop what
        // they can't say.
        assertReplaceable: (current) => {
          if (!req.ctx.body.graph && !getLinearAutomationRule(current.graph)) {
            throw boom(
              409,
              "This automation rule branches, waits, runs on a schedule or matches any of several conditions. Send it as `graph`.",
            );
          }
        },
      });

      res.send(await serializeAutomationRule(rule));
    },
  );
};

export const deactivateAutomationRuleOperation = {
  operationId: "deactivateAutomationRule",
  summary: "Pause an automation rule",
  description:
    "Stop a rule from running, and cancel its runs waiting at a delay or a Wait for review. A paused rule keeps its definition and run history: resume it with `activateAutomationRule`. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { destructive: true },
  requestParams: { path: RulePathSchema },
  responses: {
    "200": {
      description: "The paused rule",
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

      res.send(await serializeAutomationRule(rule));
    },
  );
};

export const activateAutomationRuleOperation = {
  operationId: "activateAutomationRule",
  summary: "Resume an automation rule",
  description:
    "Resume a paused rule: it runs again from the next event, or the next scheduled time. A project runs up to 100 rules at once. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { openWorld: true },
  requestParams: { path: RulePathSchema },
  responses: {
    "200": {
      description: "The resumed rule",
      content: { "application/json": { schema: AutomationRuleSchema } },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const activateAutomationRule: CreateAPIHandler = ({ post }) => {
  post(
    "/projects/{owner}/{project}/automation-rules/{ruleId}/activate",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      const rule = await activateRule({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
      });

      res.send(await serializeAutomationRule(rule));
    },
  );
};

export const deleteAutomationRuleOperation = {
  operationId: "deleteAutomationRule",
  summary: "Delete an automation rule",
  description:
    "Delete a rule, and cancel its runs waiting at a delay or a Wait for review. To stop it for a while instead, pause it with `deactivateAutomationRule`. Requires administrator access to the project.",
  tags: ["Automations"],
  security: patOrOAuthAuth(["projects:write"]),
  "x-mcp": { destructive: true },
  requestParams: { path: RulePathSchema },
  responses: {
    "204": { description: "Rule deleted" },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const deleteAutomationRule: CreateAPIHandler = ({ delete: del }) => {
  del(
    "/projects/{owner}/{project}/automation-rules/{ruleId}",
    async (req, res) => {
      const [project, auth] = await Promise.all([
        getProjectForAuth(req.ctx.auth(), req.ctx.params, null),
        req.ctx.auth(),
      ]);

      await deleteRule({
        id: req.ctx.params.ruleId,
        auth,
        projectId: project.id,
      });

      res.status(204).send();
    },
  );
};
