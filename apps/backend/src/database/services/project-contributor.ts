/**
 * Per-project access control: who, among a team's contributors, is granted
 * access to a given project and at what level.
 *
 * Team owners and members already reach every project (see
 * `Project.getPermissions`); this list only governs the contributors, who
 * otherwise see a project solely through its `defaultUserLevel`.
 *
 * Shared by the GraphQL API (`Project.contributors`,
 * `addOrUpdateProjectContributor`, `removeContributorFromProject`) and the
 * public REST API so both enforce the same rules.
 */
import type { QueryBuilder } from "objection";

import { recordAuditTrail, toAuditAccountRef } from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import { boom } from "@/util/error";

import { Account } from "../models/Account";
import type { Project } from "../models/Project";
import { ProjectUser } from "../models/ProjectUser";
import { transaction } from "../transaction";
import { isValidPgBigInt } from "../util/biginteger";
import type { UserLevel } from "../util/user-level";
import { assertProjectAdmin } from "./project";

export type ProjectUserLevel = UserLevel;

/**
 * Build the query listing a project's contributors. Callers paginate.
 *
 * `currentUserId` floats the caller to the top, so someone checking their own
 * access finds it on the first page of a long list.
 */
export function queryProjectContributors(args: {
  projectId: string;
  currentUserId: string;
}): QueryBuilder<ProjectUser, ProjectUser[]> {
  return ProjectUser.query()
    .where("project_users.projectId", args.projectId)
    .orderByRaw(
      `(CASE WHEN project_users."userId" = ? THEN 0
     ELSE project_users."id"
     END) ASC
    `,
      args.currentUserId,
    );
}

/**
 * Resolve the user behind a public account id, or throw `404`.
 */
async function getUserAccount(
  userAccountId: string,
): Promise<{ userId: string; account: Account }> {
  if (!isValidPgBigInt(userAccountId)) {
    throw boom(400, "Invalid user account ID.");
  }
  const account = await Account.query().findById(userAccountId);
  if (!account?.userId) {
    throw boom(404, "User not found.");
  }
  return { userId: account.userId, account };
}

/**
 * Grant a user access to a project, or change the level they already hold.
 * Idempotent: re-granting the level they have returns the existing row.
 */
export async function addOrUpdateProjectContributor(args: {
  project: Project;
  auth: AuthViewer;
  userAccountId: string;
  level: ProjectUserLevel;
}): Promise<ProjectUser> {
  await assertProjectAdmin(args);
  const { project, auth, level } = args;
  const { userId, account } = await getUserAccount(args.userAccountId);
  const member = toAuditAccountRef(account);

  const projectUser = await ProjectUser.query().findOne({
    projectId: project.id,
    userId,
  });

  if (projectUser) {
    if (projectUser.userLevel === level) {
      return projectUser;
    }
    const from = projectUser.userLevel;
    return transaction(async (trx) => {
      const updated = await projectUser
        .$query(trx)
        .patchAndFetch({ userLevel: level });
      await recordAuditTrail({
        trx,
        actor: auth,
        action: "project.contributor_level_changed",
        accountId: project.accountId,
        projectId: project.id,
        data: { member, from, to: level },
      });
      return updated;
    });
  }

  return transaction(async (trx) => {
    const inserted = await ProjectUser.query(trx).insertAndFetch({
      projectId: project.id,
      userId,
      userLevel: level,
    });
    await recordAuditTrail({
      trx,
      actor: auth,
      action: "project.contributor_added",
      accountId: project.accountId,
      projectId: project.id,
      data: { member, level },
    });
    return inserted;
  });
}

/**
 * Revoke a user's access to a project.
 *
 * Administrators can remove anyone; anyone can remove *themselves*, so a
 * contributor can always walk away from a project without needing an admin.
 */
export async function removeProjectContributor(args: {
  project: Project;
  auth: AuthViewer;
  /** Public account id of the contributor to remove. */
  userAccountId: string;
}): Promise<{ projectContributorId: string }> {
  const { userId, account } = await getUserAccount(args.userAccountId);

  if (userId !== args.auth.user.id) {
    await assertProjectAdmin(args);
  }

  const projectUser = await ProjectUser.query()
    .select("id")
    .findOne({ projectId: args.project.id, userId });

  if (!projectUser) {
    throw boom(404, "This user is not a contributor on the project.");
  }

  await transaction(async (trx) => {
    await projectUser.$query(trx).delete();
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "project.contributor_removed",
      accountId: args.project.accountId,
      projectId: args.project.id,
      data: { member: toAuditAccountRef(account) },
    });
  });

  return { projectContributorId: projectUser.id };
}
