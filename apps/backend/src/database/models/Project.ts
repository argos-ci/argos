import { DEFAULT_DIFF_PRESET, type DiffConfig } from "@argos/schemas/diff";
import { ProjectNameSchema } from "@argos/schemas/project";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { minimatch } from "minimatch";
import type {
  JSONSchema,
  Pojo,
  RelationMappings,
  TransactionOrKnex,
} from "objection";
import { z } from "zod";

import type { AuthViewer } from "@/auth/payload";
import config from "@/config";

import { Model } from "../util/model";
import { diffConfigJsonSchema, timestampsSchema } from "../util/schemas";
import { UserLevel, UserLevelJsonSchema } from "../util/user-level";
import { Account } from "./Account";
import { Build } from "./Build";
import { GithubRepository } from "./GithubRepository";
import { GitlabProject } from "./GitlabProject";
import { OriginRepository } from "./OriginRepository";
import { ProjectUser } from "./ProjectUser";
import { Team } from "./Team";

export type ProjectPermission =
  | "admin"
  | "review"
  | "review_dismiss"
  | "view_settings"
  | "view";
export type DeploymentAuth = "public" | "domain-private" | "private";

/**
 * Default number of occurrences before a change is considered flaky and
 * automatically ignored.
 */
export const DEFAULT_AUTO_IGNORE_CHANGES = 3;

export type ProjectAutoIgnore = {
  changes: number;
};

/**
 * Configuration of the ignore feature for a project.
 *
 * It only stores values that differ from the default. The default is:
 * - The ignore feature is enabled.
 * - Auto-ignore is enabled with {@link DEFAULT_AUTO_IGNORE_CHANGES} occurrences.
 *
 * - `enabled` absent means the ignore feature is enabled.
 * - `autoIgnore` absent means auto-ignore is enabled with the default threshold.
 * - `autoIgnore` set to `false` means auto-ignore is disabled.
 */
export type ProjectIgnoreConfig = {
  enabled?: boolean;
  autoIgnore?: false | ProjectAutoIgnore;
};

/**
 * Resolved ignore configuration with all defaults applied.
 */
export type ResolvedIgnoreConfig = {
  /** Whether the ignore feature is enabled. */
  enabled: boolean;
  /** Auto-ignore settings, or `null` when auto-ignore is disabled. */
  autoIgnore: ProjectAutoIgnore | null;
};

/**
 * Resolve a stored ignore configuration into its effective values.
 */
export function resolveIgnoreConfig(
  config: ProjectIgnoreConfig | null | undefined,
): ResolvedIgnoreConfig {
  const enabled = config?.enabled !== false;
  if (!enabled) {
    return { enabled: false, autoIgnore: null };
  }
  const autoIgnore = config?.autoIgnore;
  if (autoIgnore === false) {
    return { enabled: true, autoIgnore: null };
  }
  return {
    enabled: true,
    autoIgnore: { changes: autoIgnore?.changes ?? DEFAULT_AUTO_IGNORE_CHANGES },
  };
}

/**
 * Normalize an ignore configuration so that only values differing from the
 * default are stored. Returns `null` when the configuration matches the default.
 */
export function normalizeIgnoreConfig(
  input: ResolvedIgnoreConfig,
): ProjectIgnoreConfig | null {
  if (!input.enabled) {
    return { enabled: false };
  }
  const config: ProjectIgnoreConfig = {};
  if (input.autoIgnore === null) {
    config.autoIgnore = false;
  } else if (input.autoIgnore.changes !== DEFAULT_AUTO_IGNORE_CHANGES) {
    config.autoIgnore = { changes: input.autoIgnore.changes };
  }
  return Object.keys(config).length === 0 ? null : config;
}

const ALL_PROJECT_PERMISSIONS: ProjectPermission[] = [
  "admin",
  "review",
  "review_dismiss",
  "view_settings",
  "view",
];

export class Project extends Model {
  static override tableName = "projects";

  // Listed because the schema's `allOf` hides them from Objection: a preset is
  // a JSON string, which Postgres rejects unless it is encoded.
  static override get jsonAttributes() {
    return ["ignoreConfig", "diffConfig"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["name", "accountId"],
        properties: {
          name: z.toJSONSchema(ProjectNameSchema) as JSONSchema,
          private: { type: ["null", "boolean"] },
          defaultBaseBranch: { type: ["null", "string"] },
          autoApprovedBranchGlob: { type: ["null", "string"] },
          autoApprovalEnabled: { type: "boolean" },
          deploymentProdBranchGlob: { type: ["null", "string"] },
          accountId: { type: "string" },
          deletedAt: { type: ["string", "null"] },
          purgedAt: { type: ["string", "null"] },
          githubRepositoryId: { type: ["null", "string"] },
          gitlabProjectId: { type: ["null", "string"] },
          originRepositoryId: { type: ["null", "string"] },
          prCommentEnabled: { type: "boolean" },
          githubDeploymentEnabled: { type: "boolean" },
          githubActionsOidcEnabled: { type: "boolean" },
          tokenlessAuthEnabled: { type: "boolean" },
          deploymentEnabled: { type: "boolean" },
          deploymentAuth: {
            type: "string",
            enum: ["public", "domain-private", "private"],
          },
          summaryCheck: { type: "string", enum: ["always", "never", "auto"] },
          awaitingReviewStatus: {
            type: "string",
            enum: ["failure", "pending"],
          },
          buildNumber: { type: "integer", minimum: 0 },
          defaultUserLevel: {
            anyOf: [{ type: "null" }, UserLevelJsonSchema as JSONSchema],
          },
          diffConfig: diffConfigJsonSchema,
          ignoreConfig: {
            anyOf: [
              { type: "null" },
              {
                type: "object",
                properties: {
                  enabled: { type: "boolean" },
                  autoIgnore: {
                    anyOf: [
                      { type: "boolean" },
                      {
                        type: "object",
                        required: ["changes"],
                        properties: {
                          changes: { type: "integer", minimum: 1 },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    ],
  };

  name!: string;
  private!: boolean | null;
  defaultBaseBranch!: string | null;
  autoApprovedBranchGlob!: string | null;
  autoApprovalEnabled!: boolean;
  accountId!: string;
  /**
   * When the project was deleted, or `null` while it is live. Deleting a
   * project stamps this and a background purge drops its rows later — see
   * `deleteProject` — so use {@link Project.queryNotDeleted} to look one up.
   */
  deletedAt!: string | null;
  /**
   * When the purge removed the content of a deleted project. The row stays,
   * with its screenshot buckets, while the account lives: they hold the
   * screenshots the account consumed and is billed for.
   */
  purgedAt!: string | null;
  githubRepositoryId!: string | null;
  gitlabProjectId!: string | null;
  originRepositoryId!: string | null;
  prCommentEnabled!: boolean;
  githubDeploymentEnabled!: boolean;
  githubActionsOidcEnabled!: boolean;
  tokenlessAuthEnabled!: boolean;
  deploymentEnabled!: boolean;
  deploymentAuth!: DeploymentAuth;
  summaryCheck!: "always" | "never" | "auto";
  awaitingReviewStatus!: "failure" | "pending";
  defaultUserLevel!: UserLevel | null;
  ignoreConfig!: ProjectIgnoreConfig | null;
  /** How the project's screenshots are compared, `null` for the default. */
  diffConfig!: DiffConfig | null;
  deploymentProdBranchGlob!: string | null;
  /**
   * Last build number allocated for this project. Incremented atomically by
   * `Build.$allocateNumber`; never decremented, so a deleted build's number is
   * not handed out again.
   */
  buildNumber!: number;

  /**
   * Query the projects that have not been deleted, which is what every
   * surface serving a project to a user, to CI or to a crawler wants.
   *
   * `Project.query()` still reaches deleted rows on purpose: stamping the
   * deletion, purging it, and staff tooling all need them.
   */
  static queryNotDeleted(trx?: TransactionOrKnex) {
    return Project.query(trx).whereNull("projects.deletedAt");
  }

  /**
   * Resolve the effective ignore configuration of the project.
   */
  $getIgnoreConfig(): ResolvedIgnoreConfig {
    return resolveIgnoreConfig(this.ignoreConfig);
  }

  $getDiffConfig(): DiffConfig {
    return this.diffConfig ?? DEFAULT_DIFF_PRESET;
  }

  override $formatDatabaseJson(json: Pojo) {
    json = super.$formatDatabaseJson(json);

    [
      "name",
      "defaultBaseBranch",
      "autoApprovedBranchGlob",
      "deploymentProdBranchGlob",
    ].forEach((value) => {
      if (typeof json[value] === "string") {
        json[value] = json[value].trim() || null;
      }
    });

    return json;
  }

  static override get relationMappings(): RelationMappings {
    return {
      builds: {
        relation: Model.HasManyRelation,
        modelClass: Build,
        join: {
          from: "projects.id",
          to: "builds.projectId",
        },
      },
      account: {
        relation: Model.BelongsToOneRelation,
        modelClass: Account,
        join: {
          from: "projects.accountId",
          to: "accounts.id",
        },
      },
      githubRepository: {
        relation: Model.BelongsToOneRelation,
        modelClass: GithubRepository,
        join: {
          from: "projects.githubRepositoryId",
          to: "github_repositories.id",
        },
      },
      gitlabProject: {
        relation: Model.BelongsToOneRelation,
        modelClass: GitlabProject,
        join: {
          from: "projects.gitlabProjectId",
          to: "gitlab_projects.id",
        },
      },
      originRepository: {
        relation: Model.BelongsToOneRelation,
        modelClass: OriginRepository,
        join: {
          from: "projects.originRepositoryId",
          to: "origin_repositories.id",
        },
      },
    };
  }

  builds?: Build[];
  account?: Account;
  githubRepository?: GithubRepository | null;
  gitlabProject?: GitlabProject | null;
  originRepository?: OriginRepository | null;

  static async getPermissions(
    project: Project,
    auth: AuthViewer | null,
  ): Promise<ProjectPermission[]> {
    // A deleted project grants nothing to anyone, and this is where that is
    // enforced for the whole application. Every surface that reaches a project
    // through one of its own rows — a build, a test, a media, an automation
    // rule, addressed by id or by `{owner}/{project}` — authorizes here rather
    // than through a project lookup, so filtering the lookups cannot reach
    // them. Being the funnel also makes it fail closed: a surface added later
    // is covered without knowing that soft delete exists.
    if (project.deletedAt) {
      return [];
    }

    const [isPublic, membershipPermissions] = await Promise.all([
      project.$checkIsPublic(),
      Project.getMembershipPermissions(project, auth),
    ]);
    if (membershipPermissions.length > 0) {
      return membershipPermissions;
    }
    // A public project can at least be viewed by anyone, member or not.
    return isPublic ? ["view"] : [];
  }

  /**
   * The permissions granted by who the viewer is — staff, the owner of a
   * personal project, or team membership (fine-grained contributor access
   * included). Unlike {@link Project.getPermissions}, the project being public
   * grants nothing here: this is the input for anything scoped to "team members
   * only", such as team-visibility media, which must not open up just because
   * the project is a public one anyone may view.
   */
  static async getMembershipPermissions(
    project: Project,
    auth: AuthViewer | null,
  ): Promise<ProjectPermission[]> {
    // Repeated rather than left to the caller: this is a public entry point of
    // its own, and a deleted project has no members either.
    if (project.deletedAt) {
      return [];
    }

    // An anonymous visitor is a member of nothing.
    if (!auth) {
      return [];
    }
    const { user } = auth;

    // If it's a staff user, they have all permissions.
    if (user.staff) {
      return ALL_PROJECT_PERMISSIONS;
    }

    const { account } = await project.$fetchGraph("account", {
      skipFetched: true,
    });

    // If it's a personal project, only the owner can access the project.
    if (account.type === "user") {
      return account.userId === user.id ? ALL_PROJECT_PERMISSIONS : [];
    }

    invariant(account.teamId, "Team account has no team");
    const [projectUser, teamAccess] = await Promise.all([
      ProjectUser.query()
        .select("userLevel")
        .findOne({ projectId: project.id, userId: user.id }),
      Team.getAccess(account.teamId, auth),
    ]);

    // Outside the team, or kept out by its required sign-in method: a member
    // of nothing.
    if (teamAccess.type !== "member") {
      return [];
    }

    // If the user is part of the team, we apply permissions based on their level.
    switch (teamAccess.userLevel) {
      case "owner":
      case "billing":
      case "member":
        return ALL_PROJECT_PERMISSIONS;

      // If the user is a contributor in the team.
      case "contributor": {
        // If the user has a specific user level defined for the project
        // we use it, else we fallback to the default user level of the project.
        const userLevel = projectUser?.userLevel ?? project.defaultUserLevel;

        // If there is no user level, the contributor has no access of their own.
        if (!userLevel) {
          return [];
        }

        // Else we apply permissions based on the user level.
        switch (userLevel) {
          case "admin":
            return ALL_PROJECT_PERMISSIONS;
          case "reviewer":
            return ["review", "view_settings", "view"];
          case "viewer":
            return ["view", "view_settings"];
          default:
            assertNever(userLevel);
        }
      }
      // eslint-disable-next-line no-fallthrough
      default:
        assertNever(teamAccess.userLevel);
    }
  }

  async $getPermissions(auth: AuthViewer | null) {
    return Project.getPermissions(this, auth);
  }

  async $getMembershipPermissions(auth: AuthViewer | null) {
    return Project.getMembershipPermissions(this, auth);
  }

  async $checkIsPublic(trx?: TransactionOrKnex) {
    if (this.private !== null) {
      return !this.private;
    }

    await this.$fetchGraph(
      "[githubRepository, gitlabProject]",
      trx ? { transaction: trx, skipFetched: true } : { skipFetched: true },
    );

    if (this.githubRepository) {
      return !this.githubRepository.private;
    }

    if (this.gitlabProject) {
      return !this.gitlabProject.private;
    }

    // Origin repositories are never public.
    return false;
  }

  /**
   * Get the default repository branch or fallback to "main".
   */
  async $getDefaultGitRepoBranch() {
    await this.$fetchGraph(
      "[githubRepository, gitlabProject, originRepository]",
      {
        skipFetched: true,
      },
    );
    if (this.githubRepository) {
      return this.githubRepository.defaultBranch;
    }
    if (this.gitlabProject) {
      return this.gitlabProject.defaultBranch;
    }
    if (this.originRepository) {
      return this.originRepository.defaultBranch;
    }
    return "main";
  }

  /**
   * Get the default base branch for the project.
   * It's the branch used by default as base if other strategies are not available.
   * A `defaultBaseBranch` that is null means that the default
   * branch of the repository should be used.
   */
  async $getDefaultBaseBranch() {
    if (this.defaultBaseBranch) {
      return this.defaultBaseBranch;
    }
    return this.$getDefaultGitRepoBranch();
  }

  /**
   * Get the auto-approved branch glob for the project.
   * A `autoApprovedBranchGlob` that is null means that the default
   * branch of the repository should be used.
   * It is ignored while `autoApprovalEnabled` is off: use
   * `$getAutoApprovedBranchMatcher` to know whether a branch is auto-approved.
   */
  async $getAutoApprovedBranchGlob() {
    if (this.autoApprovedBranchGlob) {
      return this.autoApprovedBranchGlob;
    }
    return this.$getDefaultBaseBranch();
  }

  /**
   * Get a function telling whether builds on a branch are auto-approved.
   */
  async $getAutoApprovedBranchMatcher(): Promise<(branch: string) => boolean> {
    if (!this.autoApprovalEnabled) {
      return () => false;
    }
    const glob = await this.$getAutoApprovedBranchGlob();
    return (branch) => minimatch(branch, glob);
  }

  /**
   * Get the production branch glob for the project.
   * All branches that match this will be automatically marked as a production deployment.
   * It falls back to the repo branch if not found.
   */
  async $getDeploymentProductionBranchGlob() {
    if (this.deploymentProdBranchGlob) {
      return this.deploymentProdBranchGlob;
    }
    return this.$getDefaultGitRepoBranch();
  }

  /**
   * Get a function telling whether deployments of a branch are production
   * deployments.
   */
  async $getDeploymentProductionBranchMatcher(): Promise<
    (branch: string) => boolean
  > {
    const glob = await this.$getDeploymentProductionBranchGlob();
    return (branch) => minimatch(branch, glob);
  }

  async getUrl() {
    const { account } = await this.$fetchGraph("account", {
      skipFetched: true,
    });
    const pathname = `/${account.slug}/${this.name}`;
    return `${config.get("server.url")}${pathname}`;
  }
}
