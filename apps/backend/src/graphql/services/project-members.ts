import { invariant } from "@argos/util/invariant";

import type { Context } from "../context";

/** The database ids of the users who can view a project, once per request. */
export async function loadProjectMemberIds(projectId: string, ctx: Context) {
  const project = await ctx.loaders.Project.load(projectId);
  invariant(project, "Project not found");
  return ctx.loaders.ProjectMemberIds.load(project);
}

/**
 * The accounts of the users who can view a project: who can be mentioned or
 * asked for a review. Empty for an anonymous viewer.
 */
export async function getProjectMemberAccounts(
  projectId: string,
  ctx: Context,
) {
  if (!ctx.auth) {
    return [];
  }
  const userIds = await loadProjectMemberIds(projectId, ctx);
  const accounts = await Promise.all(
    [...userIds].map((userId) =>
      ctx.loaders.AccountFromRelation.load({ userId }),
    ),
  );
  return accounts.filter((account) => account !== null);
}
