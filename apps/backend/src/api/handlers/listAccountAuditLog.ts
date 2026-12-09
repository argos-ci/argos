import {
  AUDIT_LOG_ACTION_LIST,
  AUDIT_LOG_ACTIONS,
  AuditLogActionSchema,
  AuditLogAuthTypeSchema,
  type AuditLogAction,
} from "@argos/schemas/audit-log";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { AUDIT_TRAIL_DATA } from "@/audit-log/data";
import { listAuditLog, type AuditLogEntry } from "@/audit-log/list";
import { assertTeamAdmin } from "@/database/services/team-member";

import { getAccountForAuth } from "../auth/project";
import { AgentSchema, serializeAgent } from "../schema/primitives/agent";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug } from "../schema/primitives/project";
import { commaSeparatedEnum } from "../schema/primitives/query";
import { serializeUser, UserSchema } from "../schema/primitives/user";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

/**
 * The shapes `data` takes, once each, saying which actions record it. Read
 * with `action`: one variant per action would repeat the whole entry in the
 * schema for each, which MCP clients load with every tool list.
 */
function getAuditLogDataSchema() {
  const actionsBySchema = new Map<z.ZodType, AuditLogAction[]>();
  for (const action of AUDIT_LOG_ACTION_LIST) {
    const schema = AUDIT_TRAIL_DATA[action];
    actionsBySchema.set(schema, [
      ...(actionsBySchema.get(schema) ?? []),
      action,
    ]);
  }
  const [first, ...rest] = [...actionsBySchema]
    .filter(([schema]) => !schema.safeParse(null).success)
    .map(([schema, actions]) =>
      schema.meta({
        description: `For ${actions.map((action) => `\`${action}\``).join(", ")}.`,
      }),
    );
  invariant(first, "No audit log action records data");
  return z
    .union([first, ...rest])
    .nullable()
    .meta({
      description:
        "What the action recorded, as it was when it happened, in the shape of its `action`. Null for an action that records nothing, or when it no longer fits.",
    });
}

const AuditLogEntrySchema = z
  .object({
    id: z.string(),
    date: z.iso.datetime(),
    description: z.string().meta({
      description:
        "What happened, as a sentence naming who did it, e.g. `Jane Doe (jane) removed John (john) from the team`.",
    }),
    actor: z.object({
      name: z.string().meta({
        description:
          "Who acted: the user's name, or `Identity provider`, `Project API key` or `Argos` when no user did.",
      }),
      user: UserSchema.nullable().meta({
        description:
          "The user who acted, null when the team's Identity Provider, a project API key or Argos did.",
      }),
      authType: AuditLogAuthTypeSchema.nullable().meta({
        description:
          "How the user signed in: `session` (the Argos app), `pat` (a personal API key), `oauth` (an OAuth app, the CLI or an MCP client). `scim` is the Identity Provider, `project_token` a project API key. Null when Argos acted.",
      }),
      source: z.enum(["cli", "mcp"]).nullable().meta({
        description:
          "The Argos client the action came through: `cli` or `mcp`. Null for the app or a direct API call.",
      }),
      agent: AgentSchema.nullable(),
    }),
    project: z
      .object({ id: z.string(), name: z.string() })
      .nullable()
      .meta({ description: "The project the action happened in." }),
    action: AuditLogActionSchema.meta({
      description: `What was done. ${AUDIT_LOG_ACTION_LIST.map((action) => `\`${action}\`: ${AUDIT_LOG_ACTIONS[action].label}.`).join(" ")}`,
    }),
    data: getAuditLogDataSchema(),
  })
  .meta({
    description: "An action recorded in a team's audit log.",
    id: "AuditLogEntry",
  });

const ActionsParam = commaSeparatedEnum(AuditLogActionSchema, "actions").meta({
  description:
    "Only these actions, comma-separated (e.g. `member.removed,member.level_changed`).",
});

const DateParam = z.iso.datetime({ offset: true }).optional();

export const listAccountAuditLogOperation = {
  operationId: "listAccountAuditLog",
  summary: "List a team's audit log",
  description:
    "List what was done in a team, most recent first, to find who did something: members joining, leaving or changing role, sign-in settings, API keys, webhooks and integrations, project settings, transfers and deletions, ignored changes. Each entry says who acted, how they signed in, and what changed. Requires administrator access to the team.",
  tags: ["Audit log"],
  security: patOrOAuthAuth(["account:admin"]),
  requestParams: {
    path: z.object({
      accountSlug: AccountSlug.meta({ description: "Slug of the team." }),
    }),
    query: PageParamsSchema.extend({
      actions: ActionsParam,
      userId: z.string().optional().meta({
        description:
          "Only the actions of this user: the `user.id` of an entry or of `listAccountMembers`, which is the user's account id.",
      }),
      from: DateParam.meta({
        description:
          "Only the actions on or after this date, as an ISO 8601 datetime.",
      }),
      to: DateParam.meta({
        description:
          "Only the actions before this date, as an ISO 8601 datetime.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The audit log entries",
      content: {
        "application/json": { schema: paginated(AuditLogEntrySchema) },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

function serializeAuditLogEntry(
  entry: AuditLogEntry,
): z.infer<typeof AuditLogEntrySchema> {
  const { trail } = entry;
  return {
    id: trail.id,
    date: new Date(trail.date).toISOString(),
    action: entry.action,
    description: `${entry.actorName} ${entry.summary}`,
    actor: {
      name: entry.actorName,
      user: entry.actor ? serializeUser(entry.actor) : null,
      authType: trail.authType,
      source: trail.source,
      agent: serializeAgent(trail.agent),
    },
    project: entry.project,
    data: entry.data,
  };
}

export const listAccountAuditLog: CreateAPIHandler = ({ get }) => {
  get("/accounts/{accountSlug}/audit-log", async (req, res) => {
    const { page, perPage, actions, userId, from, to } = req.ctx.query;
    const auth = await req.ctx.auth();
    const account = getAccountForAuth(auth, {
      slug: req.ctx.params.accountSlug,
    });
    // Shared with the GraphQL API: the same administrators read the same log.
    await assertTeamAdmin({ account, auth });

    const { total, entries } = await listAuditLog({
      accountId: account.id,
      filters: { actions, actorId: userId, from, to },
      offset: (page - 1) * perPage,
      limit: perPage,
    });

    res.send({
      results: entries.map(serializeAuditLogEntry),
      pageInfo: { total, page, perPage },
    });
  });
};
