import type { AuditLogAuthType } from "@argos/schemas/audit-log";
import { assertNever } from "@argos/util/assertNever";
import type { TransactionOrKnex } from "objection";

import type { RequestClient } from "@/agent/request";
import { AuditTrail, type Account, type User } from "@/database/models";

import {
  AUDIT_TRAIL_DATA,
  type AuditAccountRef,
  type AuditChange,
  type AuditTrailAction,
  type AuditTrailData,
} from "./data";

/**
 * Who performed an action: a user through the web app (`session`) or a token,
 * the team's Identity Provider, a project token, or Argos itself. Argos names a
 * user when it acts for them, as it adds a user to the teams that invited
 * them at sign-up, or as its bot user. Every `AuthViewer` and API auth payload
 * is an actor.
 */
export type AuditActor =
  | { type: "session"; user: Pick<User, "id"> }
  | { type: "pat" | "oauth"; user: Pick<User, "id">; client?: RequestClient }
  | { type: "scim" }
  | { type: "project" }
  | { type: "argos"; user?: Pick<User, "id"> };

/** Argos acting on its own, from a job or on a staff request. */
export const ARGOS_ACTOR = { type: "argos" } as const satisfies AuditActor;

/** One audit trail row to write, its `data` typed by its action. */
export type AuditEntry = {
  [A in AuditTrailAction]: {
    action: A;
    accountId: string;
    projectId?: string | null;
    testId?: string | null;
    fingerprint?: string | null;
    buildId?: string | null;
  } & (AuditTrailData[A] extends null
    ? { data?: null }
    : { data: AuditTrailData[A] });
}[AuditTrailAction];

function getAuthType(actor: AuditActor): AuditLogAuthType | null {
  switch (actor.type) {
    case "session":
    case "pat":
    case "oauth":
    case "scim":
      return actor.type;
    case "project":
      return "project_token";
    case "argos":
      return null;
    default:
      return assertNever(actor);
  }
}

/** The user an actor names, if any. */
export function getUserId(actor: AuditActor): string | null {
  switch (actor.type) {
    case "session":
    case "pat":
    case "oauth":
      return actor.user.id;
    case "argos":
      return actor.user?.id ?? null;
    case "scim":
    case "project":
      return null;
    default:
      return assertNever(actor);
  }
}

/**
 * Record actions in the audit log of the accounts they happened in. Pass the
 * transaction of the write, so a write that rolls back records nothing.
 */
export async function recordAuditTrails(args: {
  actor: AuditActor;
  entries: AuditEntry[];
  trx?: TransactionOrKnex | undefined;
}): Promise<void> {
  const { actor, entries, trx } = args;
  if (entries.length === 0) {
    return;
  }
  const date = new Date().toISOString();
  const userId = getUserId(actor);
  const authType = getAuthType(actor);
  const client = "client" in actor ? actor.client : undefined;
  await AuditTrail.query(trx).insert(
    entries.map((entry) => ({
      date,
      userId,
      authType,
      source: client?.source ?? null,
      agent: client?.agent ?? null,
      accountId: entry.accountId,
      projectId: entry.projectId ?? null,
      testId: entry.testId ?? null,
      fingerprint: entry.fingerprint ?? null,
      buildId: entry.buildId ?? null,
      action: entry.action,
      // Checked here rather than typed only: a row that does not fit its
      // action reads back as nothing the log can describe.
      data: AUDIT_TRAIL_DATA[entry.action].parse(entry.data ?? null),
    })),
  );
}

/** Record an action, see {@link recordAuditTrails}. */
export async function recordAuditTrail(
  args: {
    actor: AuditActor;
    trx?: TransactionOrKnex | undefined;
  } & AuditEntry,
): Promise<void> {
  const { actor, trx, ...entry } = args;
  await recordAuditTrails({ actor, trx, entries: [entry] });
}

/** Name a user or a team in an action's data, as it is named now. */
export function toAuditAccountRef(
  account: Pick<Account, "id" | "slug" | "name">,
): AuditAccountRef {
  return { id: account.id, slug: account.slug, name: account.name };
}

function checkIsAuditValue(value: unknown): value is AuditChange["from"] {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

/**
 * The settings `patch` changes on `before`, to record with the action. Only
 * what reads as a single value keeps it: a secret or a nested setting records
 * that it changed.
 */
export function getAuditChanges(
  before: object,
  patch: object,
  options?: { secrets?: string[] },
): AuditChange[] {
  return Object.entries(patch).flatMap(([field, value]): AuditChange[] => {
    const from: unknown = Reflect.get(before, field) ?? null;
    const to: unknown = value ?? null;
    if (JSON.stringify(from) === JSON.stringify(to)) {
      return [];
    }
    const secret = options?.secrets?.includes(field);
    if (secret || !checkIsAuditValue(from) || !checkIsAuditValue(to)) {
      return [{ field, from: null, to: null }];
    }
    return [{ field, from, to }];
  });
}
