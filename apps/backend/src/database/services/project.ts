import { normalizeDiffConfig, type DiffConfig } from "@argos/schemas/diff";
import {
  PROJECT_NAME_MAX_LENGTH,
  ProjectNameSchema,
} from "@argos/schemas/project";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";
import type { PartialModelRow, QueryBuilder } from "objection";

import type { AuditTrailData } from "@/audit-log/data";
import {
  getAuditChanges,
  recordAuditTrail,
  recordAuditTrails,
  toAuditAccountRef,
  type AuditActor,
} from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import { invalidateProjectDeploymentCache } from "@/deployment/invalidate";
import { formatDiscordLink, getProjectUrl, notifyDiscord } from "@/discord";
import { boom } from "@/util/error";

import { Account } from "../models/Account";
import { AuditTrail } from "../models/AuditTrail";
import { GithubRepository } from "../models/GithubRepository";
import { GitlabProject } from "../models/GitlabProject";
import { OriginRepository } from "../models/OriginRepository";
import {
  normalizeIgnoreConfig,
  Project,
  type DeploymentAuth,
  type ResolvedIgnoreConfig,
} from "../models/Project";
import { ProjectUser } from "../models/ProjectUser";
import { Team } from "../models/Team";
import { WebhookProject } from "../models/WebhookProject";
import { transaction } from "../transaction";
import { isValidPgBigInt } from "../util/biginteger";
import { moveProjectTokens } from "./project-token";

const RESERVED_PROJECT_NAMES = ["new", "settings"];

/**
 * What a deleted project's name is parked under, so the one it held goes back
 * to the account. Lowercase, and compared as such: names collide
 * case-insensitively.
 */
const DELETED_PROJECT_NAME_PREFIX = "deleted-";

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
export function getDeletedProjectName(project: Project): string {
  return `${DELETED_PROJECT_NAME_PREFIX}${project.id}-${project.name}`.slice(
    0,
    PROJECT_NAME_MAX_LENGTH,
  );
}

/** The name a project had before {@link getDeletedProjectName} parked it. */
export function getProjectNameBeforeDeletion(
  project: Pick<Project, "id" | "name" | "deletedAt">,
): string {
  const parked = `${DELETED_PROJECT_NAME_PREFIX}${project.id}-`;
  return project.deletedAt && project.name.startsWith(parked)
    ? project.name.slice(parked.length)
    : project.name;
}

const checkProjectName = async (args: { name: string; accountId: string }) => {
  if (RESERVED_PROJECT_NAMES.includes(args.name)) {
    throw new Error("Name is reserved for internal usage");
  }

  const sameName = await Project.query()
    .select("id")
    .whereILike("name", args.name)
    .where("accountId", args.accountId)
    .first();

  if (sameName) {
    throw new Error("Name is already used by another project");
  }
};

export const resolveProjectName = async (args: {
  name: string;
  accountId: string;
  index?: number;
}): Promise<string> => {
  const index = args.index || 0;
  const name = args.index ? `${args.name}-${index}` : args.name;
  try {
    await checkProjectName({ ...args, name });
  } catch {
    return resolveProjectName({ ...args, index: index + 1 });
  }

  return name;
};

/**
 * Which projects of an account a viewer may see: every one, only those a team
 * contributor was given, or none (`null`).
 */
export type ProjectVisibility =
  | { type: "all" }
  | { type: "contributor"; userId: string }
  | null;

/**
 * The project-visibility rules for a viewer, the single source of truth shared
 * by the GraphQL API (`Account.projects`, `getVisibleProjectIds`) and the
 * public REST API (`GET /accounts/{accountSlug}/projects`):
 * - staff see every project
 * - on a user account, only the owner
 * - on a team, everyone but contributors sees all; contributors see projects
 *   they are a contributor on (or that expose a default user level); a member
 *   kept out by the team's SAML enforcement sees nothing
 */
export async function getProjectVisibility(args: {
  account: Account;
  auth: AuthViewer;
}): Promise<ProjectVisibility> {
  const { account, auth } = args;

  // Staff can view all projects
  if (auth.user.staff) {
    return { type: "all" };
  }

  switch (account.type) {
    case "user":
      return account.userId === auth.user.id ? { type: "all" } : null;
    case "team": {
      invariant(account.teamId, "Team account has no team");
      const access = await Team.getAccess(account.teamId, auth);
      if (access.type !== "member") {
        return null;
      }
      return access.userLevel === "contributor"
        ? { type: "contributor", userId: auth.user.id }
        : { type: "all" };
    }
    default:
      return assertNever(account.type);
  }
}

/**
 * Restrict a `Project` query to the projects a viewer may see. A soft-deleted
 * project is listed to nobody, staff included.
 */
export function applyProjectVisibility<R>(
  query: QueryBuilder<Project, R>,
  visibility: NonNullable<ProjectVisibility>,
): QueryBuilder<Project, R> {
  query.whereNull("projects.deletedAt");
  switch (visibility.type) {
    case "all":
      return query;
    case "contributor":
      return query.where((qb) => {
        // A contributor to the project
        qb.whereExists(
          ProjectUser.query()
            .select(1)
            .whereRaw(`projects.id = project_users."projectId"`)
            .where("userId", visibility.userId),
        )
          // Or where there is a default user level set on the project
          .orWhereNotNull("projects.defaultUserLevel");
      });
    default:
      return assertNever(visibility);
  }
}

/**
 * The ids of the projects of an account a viewer may see.
 */
export async function queryVisibleProjectIds(
  accountId: string,
  visibility: NonNullable<ProjectVisibility>,
): Promise<string[]> {
  const rows = await applyProjectVisibility(
    Project.query().where("accountId", accountId).select("projects.id"),
    visibility,
  );
  return rows.map((row) => row.id);
}

/**
 * The projects of an account a viewer may see when that is only some of them,
 * or `null` when they may see every one — deleted ones included, which still
 * count towards what the account used.
 *
 * Throws when the viewer may see nothing of the account: anything aggregated
 * over its projects describes projects they have no access to.
 */
export async function getRestrictedVisibleProjectIds(args: {
  account: Account;
  auth: AuthViewer;
}): Promise<string[] | null> {
  const visibility = await getProjectVisibility(args);
  if (!visibility) {
    throw boom(403, "You do not have access to this account.");
  }
  if (visibility.type === "all") {
    return null;
  }
  return queryVisibleProjectIds(args.account.id, visibility);
}

/**
 * Query the projects of an account visible to a viewer, most recently active
 * first (latest created project or build). Returns `null` when the viewer can
 * see no project at all. Callers apply their own pagination.
 *
 * Shared by the GraphQL API (`Account.projects`) and the public REST API
 * (`GET /accounts/{accountSlug}/projects`) so both list the exact same
 * projects in the exact same order.
 */
export function queryAccountProjects(args: {
  account: Account;
  visibility: ProjectVisibility;
}): QueryBuilder<Project, Project[]> | null {
  if (!args.visibility) {
    return null;
  }
  return applyProjectVisibility(
    Project.query()
      .where("accountId", args.account.id)
      // Sort by most recently created project or build
      .orderByRaw(
        `greatest(projects."createdAt", (select max("createdAt") from builds where builds."projectId" = projects.id)) desc`,
      ),
    args.visibility,
  );
}

/** Where a project creation originated, used in the creation notification. */
export type ProjectCreationSource = "GitHub" | "GitLab" | "Grok Origin" | null;

/**
 * Create a project owned by the given account.
 *
 * Shared by the GraphQL API and the public REST API so both enforce the exact
 * same rules: the acting user must be an administrator of the account, the name
 * must be valid and not already used, and a Discord notification is sent on
 * success.
 *
 * Throws an `HTTPError` (via `boom`): `403` when the user is not an admin, and
 * `400` when the name is invalid, reserved, or already used. The GraphQL layer
 * translates these into its own error types.
 */
export async function createProject(input: {
  account: Account;
  auth: AuthViewer;
  name: string;
  source?: ProjectCreationSource;
}): Promise<Project> {
  const permissions = await input.account.$getPermissions(input.auth);
  if (!permissions.includes("admin")) {
    throw boom(
      403,
      "You do not have permission to create a project on this account.",
    );
  }

  // Rejects invalid, reserved, and already-used names (case-insensitive).
  const name = await resolveAvailableProjectName({
    name: input.name,
    accountId: input.account.id,
  });

  const project = await insertProject({
    actor: input.auth,
    name,
    accountId: input.account.id,
  });

  await notifyProjectCreation({
    project,
    account: input.account,
    email: input.auth.user.email,
    source: input.source ?? null,
  });

  return project;
}

type RepositoryProvider =
  AuditTrailData["project.repository_linked"]["provider"];

const REPOSITORY_PROVIDERS: RepositoryProvider[] = [
  "github",
  "gitlab",
  "origin",
];

/** The column holding the repository a project is linked to on a provider. */
const REPOSITORY_COLUMNS = {
  github: "githubRepositoryId",
  gitlab: "gitlabProjectId",
  origin: "originRepositoryId",
} as const satisfies Record<RepositoryProvider, keyof Project>;

/** A repository to link a project to, named as the audit log shows it. */
export type ProjectRepositoryLink = {
  provider: RepositoryProvider;
  id: string;
  /** Its full name, `owner/name`. */
  name: string;
};

/** A project links one repository: linking one clears the others. */
function getRepositoryPatch(link: ProjectRepositoryLink) {
  return {
    githubRepositoryId: null,
    gitlabProjectId: null,
    originRepositoryId: null,
    [REPOSITORY_COLUMNS[link.provider]]: link.id,
  };
}

/**
 * Create a project, linked to the repository it is imported from, and record
 * it. Checks no permission.
 */
export async function insertProject(args: {
  actor: AuditActor;
  name: string;
  accountId: string;
  repository?: ProjectRepositoryLink;
}): Promise<Project> {
  const { actor, name, accountId, repository } = args;
  return transaction(async (trx) => {
    const project = await Project.query(trx).insertAndFetch({
      name,
      accountId,
      ...(repository ? getRepositoryPatch(repository) : {}),
    });
    const scope = { accountId, projectId: project.id };
    await recordAuditTrails({
      trx,
      actor,
      entries: [
        { ...scope, action: "project.created" },
        ...(repository
          ? [
              {
                ...scope,
                action: "project.repository_linked" as const,
                data: {
                  provider: repository.provider,
                  repository: repository.name,
                },
              },
            ]
          : []),
      ],
    });
    return project;
  });
}

/** The repository a project is linked to on a provider, as the log names it. */
async function getLinkedRepositoryName(
  project: Project,
  provider: RepositoryProvider,
): Promise<string | null> {
  const id = project[REPOSITORY_COLUMNS[provider]];
  if (!id) {
    return null;
  }
  switch (provider) {
    case "github": {
      const repository = await GithubRepository.query()
        .findById(id)
        .withGraphJoined("githubAccount");
      return repository
        ? `${repository.githubAccount.login}/${repository.name}`
        : null;
    }
    case "gitlab": {
      const repository = await GitlabProject.query().findById(id);
      return repository?.pathWithNamespace ?? null;
    }
    case "origin": {
      const repository = await OriginRepository.query().findById(id);
      return repository?.fullName ?? null;
    }
    default:
      return assertNever(provider);
  }
}

type RepositoryRef = AuditTrailData["project.repository_linked"];

async function patchProjectRepository(args: {
  project: Project;
  actor: AuditActor;
  patch: Partial<
    Record<(typeof REPOSITORY_COLUMNS)[RepositoryProvider], string | null>
  >;
  unlinked: RepositoryRef[];
  linked: RepositoryRef | null;
}): Promise<Project> {
  const { project, actor, patch, unlinked, linked } = args;
  const scope = { accountId: project.accountId, projectId: project.id };
  return transaction(async (trx) => {
    const updated = await project.$query(trx).patchAndFetch(patch);
    await recordAuditTrails({
      trx,
      actor,
      entries: [
        ...unlinked.map((data) => ({
          ...scope,
          action: "project.repository_unlinked" as const,
          data,
        })),
        ...(linked
          ? [
              {
                ...scope,
                action: "project.repository_linked" as const,
                data: linked,
              },
            ]
          : []),
      ],
    });
    return updated;
  });
}

/**
 * Link a project to a repository, in place of the one it had, and record
 * both. Checks no permission.
 */
export async function linkProjectRepository(args: {
  project: Project;
  actor: AuditActor;
  repository: ProjectRepositoryLink;
}): Promise<Project> {
  const { project, actor, repository } = args;
  const linked = { provider: repository.provider, repository: repository.name };
  const current = await Promise.all(
    REPOSITORY_PROVIDERS.map(async (provider) => {
      const name = await getLinkedRepositoryName(project, provider);
      return name ? { provider, repository: name } : null;
    }),
  );
  return patchProjectRepository({
    project,
    actor,
    patch: getRepositoryPatch(repository),
    unlinked: current.flatMap((ref) =>
      ref &&
      (ref.provider !== linked.provider || ref.repository !== linked.repository)
        ? [ref]
        : [],
    ),
    linked,
  });
}

/** Unlink a project from its repository on `provider`, and record it. */
export async function unlinkProjectRepository(args: {
  project: Project;
  actor: AuditActor;
  provider: RepositoryProvider;
}): Promise<Project> {
  const { project, actor, provider } = args;
  const name = await getLinkedRepositoryName(project, provider);
  return patchProjectRepository({
    project,
    actor,
    patch: { [REPOSITORY_COLUMNS[provider]]: null },
    unlinked: name ? [{ provider, repository: name }] : [],
    linked: null,
  });
}

/**
 * Assert that `user` administers `project`. Throws `403` otherwise.
 *
 * The single authorization gate for the project mutations below, so the GraphQL
 * API and the REST API can never drift on who is allowed to configure a
 * project.
 */
export async function assertProjectAdmin(args: {
  project: Project;
  auth: AuthViewer;
}): Promise<void> {
  const permissions = await args.project.$getPermissions(args.auth);
  if (!permissions.includes("admin")) {
    throw boom(403, "You are not an administrator of this project.");
  }
}

/**
 * Load a project by id, for the GraphQL API, which routes on project ids. The
 * REST API resolves the project from its owner and name instead.
 *
 * Deliberately does *not* authorize: the mutations below call
 * {@link assertProjectAdmin} themselves.
 */
export async function loadProjectById(id: string): Promise<Project> {
  if (!isValidPgBigInt(id)) {
    throw boom(400, "Invalid ID.");
  }
  const project = await Project.queryNotDeleted().findById(id);
  if (!project) {
    throw boom(404, "Project not found.");
  }
  return project;
}

/**
 * The settings a project update can change. Every field is optional: only the
 * ones present are written, so a caller can change one setting without
 * restating the rest.
 */
export type UpdateProjectInput = {
  name?: string | undefined;
  defaultBaseBranch?: string | null | undefined;
  autoApprovedBranchGlob?: string | null | undefined;
  autoApprovalEnabled?: boolean | undefined;
  deploymentProductionBranchGlob?: string | null | undefined;
  private?: boolean | null | undefined;
  summaryCheck?: Project["summaryCheck"] | undefined;
  awaitingReviewStatus?: Project["awaitingReviewStatus"] | undefined;
  defaultUserLevel?: Project["defaultUserLevel"] | undefined;
  ignoreConfig?: ResolvedIgnoreConfig | null | undefined;
  diffConfig?: DiffConfig | null | undefined;
  deploymentEnabled?: boolean | undefined;
  deploymentAuth?: DeploymentAuth | undefined;
  githubDeploymentEnabled?: boolean | undefined;
  githubActionsOidcEnabled?: boolean | undefined;
  tokenlessAuthEnabled?: boolean | undefined;
  prCommentEnabled?: boolean | undefined;
};

/**
 * Update a project's settings.
 *
 * Shared by the GraphQL API and the public REST API so both enforce the same
 * rules: the acting user must administer the project, a new name must be valid
 * and free on the owning account, and restricting deployments to the team
 * requires the project to belong to one.
 */
export async function updateProject(args: {
  project: Project;
  auth: AuthViewer;
  input: UpdateProjectInput;
}): Promise<Project> {
  const { project, input } = args;
  await assertProjectAdmin(args);

  const data: PartialModelRow<Project> = {};

  if (input.defaultBaseBranch !== undefined) {
    data.defaultBaseBranch = input.defaultBaseBranch ?? null;
  }

  if (input.autoApprovedBranchGlob !== undefined) {
    data.autoApprovedBranchGlob = input.autoApprovedBranchGlob ?? null;
  }

  if (
    typeof input.autoApprovalEnabled === "boolean" &&
    project.autoApprovalEnabled !== input.autoApprovalEnabled
  ) {
    data.autoApprovalEnabled = input.autoApprovalEnabled;
  }

  if (input.deploymentProductionBranchGlob !== undefined) {
    data.deploymentProdBranchGlob =
      input.deploymentProductionBranchGlob ?? null;
  }

  if (input.private !== undefined) {
    data.private = input.private;
  }

  if (input.summaryCheck != null) {
    data.summaryCheck = input.summaryCheck;
  }

  if (input.awaitingReviewStatus != null) {
    data.awaitingReviewStatus = input.awaitingReviewStatus;
  }

  if (input.defaultUserLevel !== undefined) {
    data.defaultUserLevel = input.defaultUserLevel;
  }

  if (input.ignoreConfig !== undefined) {
    data.ignoreConfig = input.ignoreConfig
      ? normalizeIgnoreConfig(input.ignoreConfig)
      : null;
  }

  if (input.diffConfig !== undefined) {
    data.diffConfig = input.diffConfig && normalizeDiffConfig(input.diffConfig);
  }

  if (
    typeof input.deploymentEnabled === "boolean" &&
    project.deploymentEnabled !== input.deploymentEnabled
  ) {
    data.deploymentEnabled = input.deploymentEnabled;
  }

  if (
    typeof input.githubDeploymentEnabled === "boolean" &&
    project.githubDeploymentEnabled !== input.githubDeploymentEnabled
  ) {
    data.githubDeploymentEnabled = input.githubDeploymentEnabled;
  }

  if (
    typeof input.githubActionsOidcEnabled === "boolean" &&
    project.githubActionsOidcEnabled !== input.githubActionsOidcEnabled
  ) {
    data.githubActionsOidcEnabled = input.githubActionsOidcEnabled;
  }

  if (
    typeof input.tokenlessAuthEnabled === "boolean" &&
    project.tokenlessAuthEnabled !== input.tokenlessAuthEnabled
  ) {
    data.tokenlessAuthEnabled = input.tokenlessAuthEnabled;
  }

  if (
    typeof input.prCommentEnabled === "boolean" &&
    project.prCommentEnabled !== input.prCommentEnabled
  ) {
    data.prCommentEnabled = input.prCommentEnabled;
  }

  if (input.deploymentAuth != null) {
    if (input.deploymentAuth === "private") {
      const { account } = await project.$fetchGraph("account", {
        skipFetched: true,
      });
      if (account.type !== "team") {
        throw boom(400, "All deployments protection requires a team.", {
          field: "deploymentAuth",
        });
      }
    }

    if (project.deploymentAuth !== input.deploymentAuth) {
      data.deploymentAuth = input.deploymentAuth;
    }
  }

  if (input.name != null && project.name !== input.name) {
    data.name = await resolveAvailableProjectName({
      name: input.name,
      accountId: project.accountId,
    });
  }

  if (Object.keys(data).length === 0) {
    return project;
  }

  // Read before patching: `patchAndFetch` mutates the instance in place.
  const changes = getAuditChanges(project, data);
  const updated = await transaction(async (trx) => {
    const updated = await project.$query(trx).patchAndFetch(data);
    if (changes.length > 0) {
      await recordAuditTrail({
        trx,
        actor: args.auth,
        action: "project.updated",
        accountId: project.accountId,
        projectId: project.id,
        data: { changes },
      });
    }
    return updated;
  });

  // If deployment access changed, invalidate the project deployment cache.
  if ("deploymentEnabled" in data || "deploymentAuth" in data) {
    await invalidateProjectDeploymentCache(project.id).catch(() => {
      // Non-blocking — best effort
    });
  }

  return updated;
}

/**
 * Validate a project name and check it is free on an account, returning it
 * normalized (the schema trims it). Translates the `checkProjectName` failures
 * into an `HTTPError` both API layers understand.
 */
async function resolveAvailableProjectName(args: {
  name: string;
  accountId: string;
}): Promise<string> {
  const parsed = ProjectNameSchema.safeParse(args.name);
  if (!parsed.success) {
    throw boom(
      400,
      parsed.error.issues[0]?.message ?? "Invalid project name.",
      { code: "PROJECT_NAME_INVALID", field: "name" },
    );
  }
  // Deleting a project parks it under `DELETED_PROJECT_NAME_PREFIX` + its id, so
  // a name a user chooses must not be able to land there first — that is the one
  // way two projects of an account could end up sharing a name.
  //
  // Checked here rather than in `checkProjectName`, which `resolveProjectName`
  // retries by appending `-1`, `-2`, …: a rejection a suffix cannot lift would
  // make that recursion unbounded.
  if (parsed.data.toLowerCase().startsWith(DELETED_PROJECT_NAME_PREFIX)) {
    throw boom(
      400,
      `A project name cannot start with "${DELETED_PROJECT_NAME_PREFIX}".`,
      {
        code: "PROJECT_NAME_INVALID",
        field: "name",
      },
    );
  }
  try {
    await checkProjectName({ name: parsed.data, accountId: args.accountId });
  } catch (error) {
    throw boom(
      400,
      error instanceof Error ? error.message : "Invalid project name.",
      { code: "PROJECT_NAME_INVALID", cause: error, field: "name" },
    );
  }
  return parsed.data;
}

/**
 * Move a project to another account, optionally renaming it on the way.
 *
 * Team members administer the team's projects, but only its owners may hand
 * one to another account. The destination must be administered too: otherwise
 * an admin of a project could push it onto any team whose id they could guess.
 */
export async function transferProject(args: {
  project: Project;
  auth: AuthViewer;
  targetAccount: Account;
  name: string;
}): Promise<Project> {
  const { project, auth, targetAccount, name } = args;
  await assertProjectAdmin({ project, auth });

  if (project.accountId === targetAccount.id) {
    throw boom(400, "Project is already owned by this account.");
  }

  const { account: previousAccount } = await project.$fetchGraph("account", {
    skipFetched: true,
  });
  // Read before patching: `patchAndFetch` mutates the instance in place.
  const previousName = project.name;

  const [previousPermissions, targetPermissions] = await Promise.all([
    previousAccount.$getPermissions(auth),
    targetAccount.$getPermissions(auth),
  ]);
  if (!previousPermissions.includes("admin")) {
    throw boom(
      403,
      "You are not an owner of this project's team. Ask an owner to transfer it.",
    );
  }
  if (!targetPermissions.includes("admin")) {
    throw boom(
      403,
      "You are not an administrator of the account you are transferring to.",
    );
  }

  const resolvedName = await resolveAvailableProjectName({
    name,
    accountId: targetAccount.id,
  });

  const transferredProject = await transaction(async (trx) => {
    const transferredProject = await project.$query(trx).patchAndFetch({
      accountId: targetAccount.id,
      name: resolvedName,
    });
    await Promise.all([
      moveProjectTokens({
        projectId: project.id,
        fromAccountId: previousAccount.id,
        toAccountId: targetAccount.id,
        trx,
      }),
      // A link to the account the project leaves is inert while the project
      // is away (see `querySubscribedWebhooks`), but would revive if it came back.
      WebhookProject.query(trx).where("projectId", project.id).delete(),
      // A project's audit trail follows it, billed usage included.
      AuditTrail.query(trx)
        .where("projectId", project.id)
        .patch({ accountId: targetAccount.id }),
    ]);
    // Moved after the trail, which would otherwise take the source account's
    // row along. That one names the project in its data alone: the project is
    // no longer the account's.
    const data = {
      projectName: previousName,
      from: toAuditAccountRef(previousAccount),
      to: toAuditAccountRef(targetAccount),
    };
    await recordAuditTrails({
      trx,
      actor: auth,
      entries: [
        { action: "project.transferred", accountId: previousAccount.id, data },
        {
          action: "project.transferred",
          accountId: targetAccount.id,
          projectId: project.id,
          data,
        },
      ],
    });
    return transferredProject;
  });

  await notifyProjectTransfer({
    project: transferredProject,
    previousAccount,
    previousName,
    targetAccount,
    email: auth.user.email,
  });

  return transferredProject;
}

/**
 * Notify a Discord channel that a new project has been created, so the team has
 * visibility into project creation regardless of the surface it came from
 * (GraphQL, the public API, or a Git provider import). Notification failures are
 * swallowed and reported to Sentry — they must never break project creation.
 *
 * Only team accounts are notified: personal accounts create too many projects
 * for the channel to stay readable, and none of them are actionable. Their
 * volume belongs to the dashboard, not to a notification.
 */
export async function notifyProjectCreation(input: {
  project: Project;
  account: Account;
  email: string | null;
  source: ProjectCreationSource;
}) {
  if (input.account.type !== "team") {
    return;
  }

  const projectLink = formatDiscordLink(
    `${input.account.slug} / ${input.project.name}`,
    getProjectUrl(input.account.slug, input.project.name),
  );

  await notifyDiscord({
    content: `
New project from ${input.account.displayName} (${
      input.email ?? "unknown email"
    }) ${
      input.source
        ? `imported from ${input.source}`
        : "created without a Git provider"
    }:
${projectLink}
`.trim(),
  }).catch((error) => {
    Sentry.captureException(error);
  });
}

/**
 * Notify a Discord channel that a project moved from a personal account to a
 * team, which is the moment a side project turns into something a team relies
 * on. Only that direction is notified: team to personal, or any transfer
 * between accounts of the same kind, carries no such signal.
 *
 * Notification failures are swallowed and reported to Sentry — they must never
 * break the transfer itself.
 */
export async function notifyProjectTransfer(input: {
  project: Project;
  previousAccount: Account;
  previousName: string;
  targetAccount: Account;
  email: string | null;
}) {
  if (
    input.previousAccount.type !== "user" ||
    input.targetAccount.type !== "team"
  ) {
    return;
  }

  const targetLink = formatDiscordLink(
    `${input.targetAccount.slug} / ${input.project.name}`,
    getProjectUrl(input.targetAccount.slug, input.project.name),
  );

  await notifyDiscord({
    content: `
Project transferred to a team by ${input.email ?? "unknown email"}:
${input.previousAccount.slug} / ${input.previousName} → ${targetLink}
`.trim(),
  }).catch((error) => {
    Sentry.captureException(error);
  });
}
