import {
  AUDIT_LOG_ACTION_LIST,
  type AuditLogAction,
} from "@argos/schemas/audit-log";
import { captureException } from "@sentry/node";

import { Account, AuditTrail, Project, Test } from "@/database/models";
import { getProjectNameBeforeDeletion } from "@/database/services/project";
import { isValidPgBigInt } from "@/database/util/biginteger";

import {
  parseAuditTrailData,
  type AuditTrailAction,
  type AuditTrailData,
} from "./data";
import {
  summarizeAuditTrail,
  summarizeUnreadableAuditTrail,
  type AuditSummaryContext,
} from "./describe";

export type AuditLogFilters = {
  /** Only these actions. */
  actions?: AuditLogAction[] | null | undefined;
  /** Only the actions of this user, by the id of their account. */
  actorId?: string | null | undefined;
  /** Only the actions on or after this date. */
  from?: string | null | undefined;
  /** Only the actions before this date. */
  to?: string | null | undefined;
};

/** An audit log row, with what reading it needs. */
export type AuditLogEntry = {
  trail: AuditTrail;
  action: AuditLogAction;
  /** What the action recorded, null when it no longer fits its schema. */
  data: AuditTrailData[AuditLogAction] | null;
  /** The personal account of the user who acted. */
  actor: Account | null;
  /** Who acted, named: the user, or what acted without one. */
  actorName: string;
  project: { id: string; name: string } | null;
  /** What happened, as a phrase starting with its verb. */
  summary: string;
};

function getActorName(
  actor: Account | null,
  authType: AuditTrail["authType"],
): string {
  if (actor) {
    return actor.displayName;
  }
  switch (authType) {
    case "scim":
      return "Identity provider";
    case "project_token":
      return "Project API key";
    default:
      return "Argos";
  }
}

function readAuditTrail<A extends AuditLogAction>(
  action: A,
  raw: unknown,
  context: AuditSummaryContext,
): { data: AuditTrailData[A] | null; summary: string } {
  const parsed = parseAuditTrailData(action, raw);
  if (!parsed) {
    // Rows are checked on write, so a data shape changed without its rows.
    captureException(new Error("An audit trail does not fit its action"), {
      extra: { action },
    });
    return { data: null, summary: summarizeUnreadableAuditTrail(action) };
  }
  return {
    data: parsed.data,
    summary: summarizeAuditTrail(action, parsed.data, context),
  };
}

function checkIsAuditLogAction(
  action: AuditTrailAction,
): action is AuditLogAction {
  return AUDIT_LOG_ACTION_LIST.some((listed) => listed === action);
}

/**
 * List the audit log of an account, most recent first. Authorize first: the
 * log names every member and what they did.
 */
export async function listAuditLog(args: {
  accountId: string;
  filters: AuditLogFilters;
  offset: number;
  limit: number;
}): Promise<{ total: number; entries: AuditLogEntry[] }> {
  const { accountId, filters, offset, limit } = args;
  const query = AuditTrail.query()
    .where("accountId", accountId)
    .whereIn(
      "action",
      filters.actions?.length ? filters.actions : AUDIT_LOG_ACTION_LIST,
    )
    .orderBy("date", "desc")
    .orderBy("id", "desc");

  if (filters.actorId) {
    if (!isValidPgBigInt(filters.actorId)) {
      return { total: 0, entries: [] };
    }
    query.whereIn(
      "userId",
      Account.query().select("userId").where("id", filters.actorId),
    );
  }
  if (filters.from) {
    query.where("date", ">=", filters.from);
  }
  if (filters.to) {
    query.where("date", "<", filters.to);
  }

  const { results, total } = await query.range(offset, offset + limit - 1);
  const trails = results.flatMap((trail) => {
    const { action } = trail;
    return checkIsAuditLogAction(action) ? [{ trail, action }] : [];
  });

  const userIds = new Set(trails.flatMap(({ trail }) => trail.userId ?? []));
  const projectIds = new Set(
    trails.flatMap(({ trail }) => trail.projectId ?? []),
  );
  const testIds = new Set(trails.flatMap(({ trail }) => trail.testId ?? []));
  // A page of team actions names no project nor test: skip those queries.
  const [actors, projects, tests] = await Promise.all([
    userIds.size > 0 ? Account.query().whereIn("userId", [...userIds]) : [],
    projectIds.size > 0
      ? Project.query()
          .select("id", "name", "deletedAt")
          .whereIn("id", [...projectIds])
      : [],
    testIds.size > 0
      ? Test.query()
          .select("id", "name")
          .whereIn("id", [...testIds])
      : [],
  ]);
  const actorByUserId = new Map(
    actors.map((account) => [account.userId, account]),
  );
  const projectById = new Map(
    projects.map((project) => [
      project.id,
      { id: project.id, name: getProjectNameBeforeDeletion(project) },
    ]),
  );
  const testById = new Map(tests.map((test) => [test.id, test]));

  return {
    total,
    entries: trails.map(({ trail, action }) => {
      const project = trail.projectId
        ? (projectById.get(trail.projectId) ?? null)
        : null;
      const actor = trail.userId
        ? (actorByUserId.get(trail.userId) ?? null)
        : null;
      const { data, summary } = readAuditTrail(action, trail.data, {
        projectName: project?.name ?? null,
        testName: trail.testId
          ? (testById.get(trail.testId)?.name ?? null)
          : null,
      });
      return {
        trail,
        action,
        data,
        actor,
        actorName: getActorName(actor, trail.authType),
        project,
        summary,
      };
    }),
  };
}

/**
 * The users who appear in an account's audit log, to filter it by: members
 * who left are still there.
 */
export async function listAuditLogActors(
  accountId: string,
): Promise<Account[]> {
  return Account.query()
    .whereIn(
      "userId",
      AuditTrail.query()
        .distinct("userId")
        .where("accountId", accountId)
        .whereIn("action", AUDIT_LOG_ACTION_LIST)
        .whereNotNull("userId"),
    )
    .orderByRaw("coalesce(name, slug)");
}
