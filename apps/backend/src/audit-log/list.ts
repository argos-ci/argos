import {
  AUDIT_LOG_ACTION_LIST,
  type AuditLogAction,
} from "@argos/schemas/audit-log";

import {
  Account,
  AuditTrail,
  Project,
  Test,
  type AuditTrailAction,
} from "@/database/models";
import { getProjectNameBeforeDeletion } from "@/database/services/project";
import { isValidPgBigInt } from "@/database/util/biginteger";

import { summarizeAuditTrail } from "./describe";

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
      return "Project token";
    default:
      return "Argos";
  }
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
  const [actors, projects, tests] = await Promise.all([
    Account.query().whereIn("userId", [...userIds]),
    Project.query()
      .select("id", "name", "deletedAt")
      .whereIn("id", [...projectIds]),
    Test.query()
      .select("id", "name")
      .whereIn("id", [...testIds]),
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
      return {
        trail,
        action,
        actor,
        actorName: getActorName(actor, trail.authType),
        project,
        summary: summarizeAuditTrail(action, trail.data, {
          projectName: project?.name ?? null,
          testName: trail.testId
            ? (testById.get(trail.testId)?.name ?? null)
            : null,
        }),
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
