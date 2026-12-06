import { PROJECT_NAME_MAX_LENGTH } from "@argos/schemas/project";
import { invariant } from "@argos/util/invariant";
import { TransactionOrKnex } from "objection";

import type { AuthViewer } from "@/auth/payload";
import {
  Account,
  AuditTrail,
  Project,
  ProjectDomain,
  ProjectUser,
  TeamUser,
} from "@/database/models";
import {
  getProjectVisibility,
  queryVisibleProjectIds,
  DELETED_PROJECT_NAME_PREFIX,
} from "@/database/services/project";
import { detachDomainAlias } from "@/database/services/project-domain";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { deleteDomainTenant } from "@/deployment/cloudfront";
import { invalidateDeploymentCache } from "@/deployment/invalidate";
import { sendNotification } from "@/notification";

import { invalidId } from "../util";

async function getProjectDeleteNotificationRecipients(project: Project) {
  const { account } = await project.$fetchGraph("account", {
    skipFetched: true,
  });

  if (account.type !== "team") {
    return account.$getOwnerIds();
  }

  const teamId = account.teamId;
  invariant(teamId, "project.account.teamId is undefined");

  const [ownerIds, teamContributors, projectContributors] = await Promise.all([
    account.$getOwnerIds(),
    TeamUser.query()
      .select("userId")
      .where("team_users.teamId", teamId)
      .where("team_users.userLevel", "contributor")
      .orderBy("userId", "asc"),
    ProjectUser.query()
      .select("project_users.userId", "project_users.userLevel")
      .where("project_users.projectId", project.id),
  ]);

  const projectContributorsById = new Map(
    projectContributors.map((contributor) => [contributor.userId, contributor]),
  );

  const projectAdminContributorIds = teamContributors
    .filter((contributor) => {
      const projectContributor = projectContributorsById.get(
        contributor.userId,
      );
      const level = projectContributor?.userLevel ?? project.defaultUserLevel;
      return level === "admin";
    })
    .map((contributor) => contributor.userId);

  return [...new Set([...ownerIds, ...projectAdminContributorIds])];
}

/**
 * Get a project by ID, ensuring the user has admin permissions.
 */
export async function getAdminProject(args: {
  id: string;
  auth: AuthViewer | null;
}): Promise<Project> {
  if (!isValidPgBigInt(args.id)) {
    throw invalidId();
  }
  invariant(args.auth, "no user");
  const project = await Project.queryNotDeleted()
    .findById(args.id)
    .throwIfNotFound();
  const permissions = await project.$getPermissions(args.auth);
  invariant(permissions.includes("admin"), "not admin");
  return project;
}

/**
 * Resolve the ids of the projects an authenticated user can see within an
 * account.
 *
 * Returns an empty array when the user can see nothing, so callers can short
 * circuit without a query.
 */
export async function getVisibleProjectIds(args: {
  account: Account;
  auth: AuthViewer;
}): Promise<string[]> {
  const visibility = await getProjectVisibility(args);
  return visibility ? queryVisibleProjectIds(args.account.id, visibility) : [];
}

/**
 * Delete a project after checking permissions.
 *
 * Stamping the row stops serving the project at once: the surfaces that
 * resolve one all filter on `deletedAt`, most of them through
 * {@link Project.queryNotDeleted}. Its builds, screenshots and files go later,
 * in `purgeDeletedProjects`.
 */
export async function deleteProject(args: {
  id: string;
  auth: AuthViewer | null;
}) {
  const project = await getAdminProject({
    id: args.id,
    auth: args.auth,
  }).then((project) => project.$fetchGraph("account"));
  const recipients = await getProjectDeleteNotificationRecipients(project);

  invariant(args.auth, "An anonymous viewer got admin access to a project");
  const userId = args.auth.user.id;
  const released = await transaction((trx) =>
    stampProjectDeleted({ project, userId, trx }),
  );

  // Lost the race, so the request that won it owns the notification.
  if (released === null) {
    return;
  }

  await dropReleasedDomains(released);

  if (recipients.length > 0) {
    await sendNotification({
      type: "project_deleted",
      data: {
        accountType: project.account.type,
        accountName: project.account.name,
        accountSlug: project.account.slug,
        projectName: project.name,
      },
      recipients,
    });
  }
}

export type ReleasedDomains = {
  cloudfrontTenantIds: string[];
  domains: string[];
};

/**
 * Stamp a project deleted by `userId`, or by Argos, and release its domains, or
 * return `null` when it already was. Hand the result to
 * {@link dropReleasedDomains} once the transaction commits.
 */
export async function stampProjectDeleted(args: {
  project: Project;
  userId: string | null;
  trx: TransactionOrKnex;
}): Promise<ReleasedDomains | null> {
  // The stamp is the gate, not any read before it: a concurrent request blocks
  // on the row, re-checks `deletedAt IS NULL` and updates nothing.
  const stamped = await Project.query(args.trx)
    .findById(args.project.id)
    .whereNull("projects.deletedAt")
    .patch({
      name: getDeletedProjectName(args.project),
      deletedAt: new Date().toISOString(),
    });

  if (stamped === 0) {
    return null;
  }

  await AuditTrail.query(args.trx).insert({
    date: new Date().toISOString(),
    projectId: args.project.id,
    userId: args.userId,
    action: "project.deleted",
    data: { projectName: args.project.name },
  });

  // Released now rather than by the purge: a CloudFront tenant is billed for as
  // long as it exists, and a domain left claimed cannot move to another
  // project.
  return releaseProjectDomains({ projectId: args.project.id, trx: args.trx });
}

/**
 * Drop what {@link stampProjectDeleted} released, after its transaction
 * commits: neither rolls back with it. A CloudFront tenant is billed, and the
 * edge caches `/v2/deployments/resolve/{domain}` for minutes, so the deployment
 * stays publicly live until it is purged.
 */
export async function dropReleasedDomains(
  released: ReleasedDomains,
): Promise<void> {
  await Promise.all([
    ...released.cloudfrontTenantIds.map((id) => deleteDomainTenant(id)),
    ...released.domains.map((domain) => invalidateDeploymentCache(domain)),
  ]);
}

/**
 * The name a deleted project is parked under, which frees the one it held: the
 * account is meant to be able to recreate what it just removed.
 *
 * The id leads, so two parked names can never collide — the same name can be
 * deleted, recreated and deleted again — and it survives the truncation below.
 * The original trails it because a deleted project is still listed in the usage
 * charts, and this is the name they label it with.
 *
 * Truncated to `PROJECT_NAME_MAX_LENGTH`: the prefix must not push the name
 * past what the `name` property is validated against on the way in.
 */
function getDeletedProjectName(project: Project): string {
  return `${DELETED_PROJECT_NAME_PREFIX}${project.id}-${project.name}`.slice(
    0,
    PROJECT_NAME_MAX_LENGTH,
  );
}

/**
 * Release a project's domains: the `project_domains` rows and the
 * `deployment_aliases` rows that answer for them. Returns the CloudFront
 * tenants to drop once the transaction commits.
 *
 * The alias has to go explicitly: resolution reads `deployment_aliases`, and a
 * deleted project keeps its deployments, so an orphaned alias keeps answering.
 * `deployment_aliases.alias` is globally unique, so the orphan would also keep
 * the domain from every other project.
 */
async function releaseProjectDomains(args: {
  projectId: string;
  trx: TransactionOrKnex;
}): Promise<ReleasedDomains> {
  const projectDomains = await ProjectDomain.query(args.trx)
    .select("domain", "cloudfrontTenantId")
    .where({ projectId: args.projectId });

  const domains = projectDomains.map((projectDomain) => projectDomain.domain);

  await Promise.all(
    domains.map((domain) => detachDomainAlias(domain, args.trx)),
  );
  await ProjectDomain.query(args.trx)
    .where("projectId", args.projectId)
    .delete();

  return {
    domains,
    cloudfrontTenantIds: projectDomains
      .map((projectDomain) => projectDomain.cloudfrontTenantId)
      .filter((id): id is string => id !== null),
  };
}
