import type { BuildAggregatedStatus } from "@argos/schemas/build-status";
import type { BuildType } from "@argos/schemas/build-type";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import { recordAuditTrail } from "@/audit-log/record";
import type { AuthSessionPayload } from "@/auth/payload";
import { isUniqueViolationError } from "@/database/error";
import {
  Account,
  Build,
  GithubInstallation,
  GitlabProject,
  OriginRepository,
  Project,
  ProjectDomain,
  Screenshot,
} from "@/database/models";
import { queryAutomationRules } from "@/database/services/automation-rule";
import {
  getProjectBuildNames,
  getProjectPullRequestAuthors,
  queryBuilds,
  resolveBuildsFilters,
} from "@/database/services/build";
import {
  queryIgnoredChanges,
  type IgnoredChangesOrder,
} from "@/database/services/ignored-change";
import {
  createProject as createProjectService,
  insertProject,
  linkProjectRepository,
  loadProjectById,
  notifyProjectCreation,
  resolveProjectName,
  transferProject as transferProjectService,
  unlinkProjectRepository,
  updateProject as updateProjectService,
} from "@/database/services/project";
import {
  addOrUpdateProjectContributor,
  queryProjectContributors,
  removeProjectContributor,
} from "@/database/services/project-contributor";
import { upsertProductionInternalProjectDomain } from "@/database/services/project-domain";
import { loadAccountById } from "@/database/services/team-member";
import { queryActiveTests } from "@/database/services/test";
import { isValidPgBigInt } from "@/database/util/biginteger";
import {
  addCustomDomain,
  checkHasAccessToCustomDomains,
  getAccountCustomDomainsAvailability,
  reconcileCustomDomain,
  removeCustomDomain,
} from "@/deployment/custom-domain";
import { invalidateDeploymentCache } from "@/deployment/invalidate";
import { queryDeployments } from "@/deployment/query";
import { getInstallationOctokit } from "@/github/client";
import {
  checkInstallationUsesProxy,
  getStaticIpAddresses,
} from "@/github/static-ip";
import {
  formatGlProject,
  getGitlabBaseUrl,
  getGitlabClientFromAccount,
} from "@/gitlab";
import {
  checkUserCanUseInstallation,
  getOrCreateGithubRepository,
} from "@/graphql/services/github";
import { checkOriginEnabled } from "@/origin/access";
import { HTTPError } from "@/util/error";
import { safeParseTestId } from "@/util/test-id";

import {
  IBuildStatus,
  ICustomDomainsAvailability,
  IDeploymentAuth,
  IIgnoredChangesOrderBy,
  IProjectCustomDomainPendingReason,
  IProjectPermission,
  IProjectUserLevel,
  IResolvers,
} from "../__generated__/resolver-types";
import type { Context } from "../context";
import { assertTeamAuthMethodSatisfied } from "../services/account";
import { deleteProject, getAdminProject } from "../services/project";
import { getProjectMemberAccounts } from "../services/project-members";
import { primeActiveTestMetrics } from "../services/test";
import {
  assertAuth,
  badUserInput,
  forbidden,
  invalidId,
  toGraphQLError,
  unauthenticated,
} from "../util";
import { fromGraphQLDiffConfigInput } from "./DiffConfig";
import { paginateResult } from "./PageInfo";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum SummaryCheck {
    always
    never
    auto
  }

  enum AwaitingReviewStatus {
    failure
    pending
  }

  enum DeploymentAuth {
    public
    domainPrivate
    private
  }

  enum GitHubAppType {
    main
    light
  }

  type GithubRepository implements Node {
    id: ID!
    defaultBranch: String!
    private: Boolean!
  }

  type ProjectContributorConnection implements Connection {
    pageInfo: PageInfo!
    edges: [ProjectContributor!]!
  }

  type AutoIgnoreSettings {
    changes: Int!
  }

  input AutoIgnoreSettingsInput {
    changes: Int!
  }

  type IgnoreConfig {
    "Whether the ignore feature is enabled for this project"
    enabled: Boolean!
    "Auto-ignore settings, null when auto-ignore (or the ignore feature) is disabled"
    autoIgnore: AutoIgnoreSettings
  }

  input IgnoreConfigInput {
    "Whether the ignore feature is enabled for this project"
    enabled: Boolean!
    "Auto-ignore settings, null to disable auto-ignore"
    autoIgnore: AutoIgnoreSettingsInput
  }

  """
  How a project's ignored changes are ordered: by when each was last ignored
  (\`ignoredAt\`), by how often it came back since
  (\`occurrencesSinceIgnored\`), or by when it last appeared (\`lastSeenDiff\`).
  A missing date sorts as the oldest, and ties fall back to the ignore date.
  """
  enum IgnoredChangesOrderBy {
    IGNORED_AT_ASC
    IGNORED_AT_DESC
    OCCURRENCES_ASC
    OCCURRENCES_DESC
    LAST_SEEN_ASC
    LAST_SEEN_DESC
  }

  type ProjectContributor implements Node {
    id: ID!
    user: User!
    project: Project!
    level: ProjectUserLevel!
  }

  enum ProjectUserLevel {
    admin
    reviewer
    viewer
  }

  enum ProjectPermission {
    admin
    review
    review_dismiss
    view_settings
    view
  }

  input BuildsFilterInput {
    name: String
    type: [BuildType!]
    status: [BuildStatus!]
    "GitHub login of the person who opened the pull request"
    author: String
    "Search in build name, branch and commit"
    search: String
  }

  input TestsFilterInput {
    buildName: String
    search: String
  }

  input DeploymentsFilterInput {
    environment: DeploymentEnvironment
    status: DeploymentStatus
    "Keep the deployments hosted outside Argos (true) or by Argos (false)"
    external: Boolean
    "Search in branch and commit"
    search: String
  }

  type GithubIpAllowListBlock {
    "Whether GitHub refused calls that already left from Argos's static IP addresses"
    staticIp: Boolean!
    "Argos's static IP addresses, to add to the allow list"
    staticIpAddresses: [String!]!
  }

  type Project implements Node {
    id: ID!
    name: String!
    "Total number of builds for this project"
    buildsCount: Int!
    "Builds associated to the project"
    builds(
      first: Int = 30
      after: Int = 0
      filters: BuildsFilterInput
    ): BuildConnection!
    "A single build linked to the project"
    build(number: Int!): Build
    "Test associated to the project"
    test(id: ID!): Test
    "Latest auto-approved build"
    latestAutoApprovedBuild: Build
    "Latest build"
    latestBuild: Build
    "Latest production deployment"
    latestProductionDeployment: Deployment
    "Determine permissions of the current user"
    permissions: [ProjectPermission!]!
    "Owner of the project"
    account: Account!
    "Repository associated to the project"
    repository: Repository
    """
    Set while GitHub refuses Argos access to the repository because its owner
    has an IP allow list enabled that does not include Argos. Only disclosed to
    project members.
    """
    githubIpAllowListBlock: GithubIpAllowListBlock
    "Default base branch"
    defaultBaseBranch: String!
    "Default base branch edited by the user"
    customDefaultBaseBranch: String
    "Glob pattern for auto-approved branches, ignored while autoApprovalEnabled is false"
    autoApprovedBranchGlob: String!
    "Glob pattern for auto-approved branches edited by the user"
    customAutoApprovedBranchGlob: String
    "Whether builds on branches matching the auto-approved glob are approved automatically"
    autoApprovalEnabled: Boolean!
    "Glob pattern for production deployment branches"
    deploymentProductionBranchGlob: String!
    "Glob pattern for production deployment branches edited by the user"
    customDeploymentProductionBranchGlob: String
    "Whether Argos serves the deployments it hosts. Deployments hosted elsewhere are not affected."
    deploymentEnabled: Boolean!
    "Deployment authentication policy"
    deploymentAuth: DeploymentAuth!
    "Whether deployments are reported to GitHub as GitHub deployments"
    githubDeploymentEnabled: Boolean!
    "Check if the project is public or not"
    public: Boolean!
    "Override repository's Github privacy"
    private: Boolean
    "Current month used screenshots"
    currentPeriodScreenshots: ScreenshotsCount!
    "Total screenshots used"
    totalScreenshots: Int!
    "Project slug"
    slug: String!
    "Pull request comment enabled"
    prCommentEnabled: Boolean!
    "GitHub Actions OIDC authentication enabled"
    githubActionsOidcEnabled: Boolean!
    "Tokenless authentication enabled"
    tokenlessAuthEnabled: Boolean!
    "Summary check"
    summaryCheck: SummaryCheck!
    "Status reported to the Git provider while changes wait for a review"
    awaitingReviewStatus: AwaitingReviewStatus!
    "Build names"
    buildNames: [String!]!
    "People who opened a pull request on the GitHub repository in the last 90 days"
    pullRequestAuthors: [GithubAccount!]!
    "Contributors"
    contributors(after: Int = 0, first: Int = 30): ProjectContributorConnection!
    "Users who can view the project, such as who an automation can ask for a review"
    members: [User!]!
    "Automation rules, active and paused. Null when the viewer is not an administrator of the project."
    automationRules(after: Int = 0, first: Int = 30): AutomationRuleConnection
    "Default user access level applied to members that are not contributors"
    defaultUserLevel: ProjectUserLevel
    "Ignore feature configuration"
    ignoreConfig: IgnoreConfig!
    "How the project's screenshots are compared, unless the SDK sets it"
    diffConfig: DiffConfig!
    "Changes currently ignored in this project, most recently ignored first by default"
    ignoredChanges(
      after: Int = 0
      first: Int = 30
      orderBy: IgnoredChangesOrderBy! = IGNORED_AT_DESC
    ): TestChangesConnection!
    "List all tests in a project"
    tests(
      after: Int = 0
      first: Int = 30
      period: MetricsPeriod!
      filters: TestsFilterInput
    ): TestConnection!
    "Deployments associated to the project"
    deployments(
      after: Int = 0
      first: Int = 30
      filters: DeploymentsFilterInput
    ): DeploymentConnection!
    "Production deployment domain"
    domain: String
    "Custom domains serving the project's production deployments"
    customDomains: [ProjectCustomDomain!]!
    "Whether custom domains are available, and if not, what would unlock them"
    customDomainsAvailability: CustomDomainsAvailability!
  }

  enum CustomDomainsAvailability {
    "Usable now"
    available
    "The team has no active subscription: subscribing unlocks it"
    requires_subscription
    "The plan does not include it and cannot be changed without us"
    requires_contact
    "Personal accounts cannot use custom domains"
    requires_team
  }

  enum ProjectCustomDomainStatus {
    "Waiting for the customer's DNS record and the TLS certificate"
    pending
    "Serving traffic"
    active
    "Provisioning failed, see statusReason"
    failed
  }

  enum ProjectCustomDomainPendingReason {
    "The customer has not pointed their DNS record at us yet"
    dns
    "DNS is in place; the TLS certificate is being issued"
    certificate
  }

  type ProjectCustomDomain implements Node {
    id: ID!
    domain: String!
    status: ProjectCustomDomainStatus!
    "What a pending domain is waiting on. Null unless pending."
    pendingReason: ProjectCustomDomainPendingReason
    "The hostname the customer must point their DNS record at"
    routingEndpoint: String
    "Why the domain is not serving, when it is not"
    statusReason: String
    createdAt: DateTime!
  }

  extend type Query {
    "Get a project"
    project(accountSlug: String!, projectName: String!): Project
    "Get a project"
    projectById(id: ID!): Project
  }

  type ProjectConnection implements Connection {
    pageInfo: PageInfo!
    edges: [Project!]!
  }

  input CreateProjectInput {
    name: String!
    accountSlug: String!
  }

  input ImportGithubProjectInput {
    repo: String!
    owner: String!
    accountSlug: String!
    installationId: String!
  }

  input ImportGitlabProjectInput {
    gitlabProjectId: ID!
    accountSlug: String!
  }

  input ImportOriginProjectInput {
    originRepositoryId: ID!
    accountSlug: String!
  }

  input UpdateProjectInput {
    id: ID!
    defaultBaseBranch: String
    autoApprovedBranchGlob: String
    autoApprovalEnabled: Boolean
    deploymentProductionBranchGlob: String
    private: Boolean
    name: String
    summaryCheck: SummaryCheck
    awaitingReviewStatus: AwaitingReviewStatus
    defaultUserLevel: ProjectUserLevel
    ignoreConfig: IgnoreConfigInput
    "null restores the default"
    diffConfig: DiffConfigInput
    deploymentEnabled: Boolean
    deploymentAuth: DeploymentAuth
    githubDeploymentEnabled: Boolean
    githubActionsOidcEnabled: Boolean
    tokenlessAuthEnabled: Boolean
  }

  input TransferProjectInput {
    id: ID!
    name: String!
    targetAccountId: ID!
  }

  input LinkGithubRepositoryInput {
    projectId: ID!
    repo: String!
    owner: String!
    installationId: String!
  }

  input UnlinkGithubRepositoryInput {
    projectId: ID!
  }

  input LinkGitlabProjectInput {
    projectId: ID!
    gitlabProjectId: ID!
  }

  input UnlinkGitlabProjectInput {
    projectId: ID!
  }

  input LinkOriginRepositoryInput {
    projectId: ID!
    originRepositoryId: ID!
  }

  input UnlinkOriginRepositoryInput {
    projectId: ID!
  }

  input UpdateProjectPrCommentInput {
    projectId: ID!
    enabled: Boolean!
  }

  input AddContributorToProjectInput {
    projectId: ID!
    userAccountId: ID!
    level: ProjectUserLevel!
  }

  input UpdateProjectDomainInput {
    projectId: ID!
    domain: String!
  }

  input AddProjectCustomDomainInput {
    projectId: ID!
    domain: String!
  }

  input ProjectCustomDomainInput {
    projectCustomDomainId: ID!
  }

  input RemoveContributorFromProjectInput {
    projectId: ID!
    userAccountId: ID!
  }

  type RemoveContributorFromProjectPayload {
    projectContributorId: ID!
  }

  extend type Mutation {
    "Create a project without connecting a Git provider"
    createProject(input: CreateProjectInput!): Project!
    "Import a project from GitHub"
    importGithubProject(input: ImportGithubProjectInput!): Project!
    "Import a project from GitLab"
    importGitlabProject(input: ImportGitlabProjectInput!): Project!
    "Update Project"
    updateProject(input: UpdateProjectInput!): Project!
    "Link GitHub Repository"
    linkGithubRepository(input: LinkGithubRepositoryInput!): Project!
    "Unlink GitHub Repository"
    unlinkGithubRepository(input: UnlinkGithubRepositoryInput!): Project!
    "Link Gitlab Project"
    linkGitlabProject(input: LinkGitlabProjectInput!): Project!
    "Unlink Gitlab Project"
    unlinkGitlabProject(input: UnlinkGitlabProjectInput!): Project!
    "Import a Grok Origin repository as a new project"
    importOriginProject(input: ImportOriginProjectInput!): Project!
    "Link a Grok Origin repository to a project"
    linkOriginRepository(input: LinkOriginRepositoryInput!): Project!
    "Unlink the Grok Origin repository of a project"
    unlinkOriginRepository(input: UnlinkOriginRepositoryInput!): Project!
    "Transfer Project to another account"
    transferProject(input: TransferProjectInput!): Project!
    "Delete Project"
    deleteProject(id: ID!): Boolean!
    "Set project pull request comment"
    updateProjectPrComment(input: UpdateProjectPrCommentInput!): Project!
    "Add contributor to project"
    addOrUpdateProjectContributor(
      input: AddContributorToProjectInput!
    ): ProjectContributor!
    "Update the production deployment domain"
    updateProjectDomain(input: UpdateProjectDomainInput!): Project!
    "Attach a custom domain to the project's production deployments"
    addProjectCustomDomain(input: AddProjectCustomDomainInput!): Project!
    "Re-check a custom domain's provisioning state against CloudFront"
    checkProjectCustomDomain(
      input: ProjectCustomDomainInput!
    ): ProjectCustomDomain!
    "Detach a custom domain and stop serving it"
    removeProjectCustomDomain(input: ProjectCustomDomainInput!): Project!
    removeContributorFromProject(
      input: RemoveContributorFromProjectInput!
    ): RemoveContributorFromProjectPayload!
  }
`;

async function importGithubProject(props: {
  accountSlug: string;
  creator: AuthSessionPayload;
  repo: string;
  owner: string;
  installationId: string;
}) {
  const account = await Account.query()
    .findOne({ slug: props.accountSlug })
    .throwIfNotFound();

  const permissions = await account.$getPermissions(props.creator);

  if (!permissions.includes("admin")) {
    throw forbidden();
  }

  const installation = await GithubInstallation.query()
    .findOne({ githubId: props.installationId })
    .throwIfNotFound();

  const canUseInstallation = await checkUserCanUseInstallation({
    userAccount: props.creator.account,
    installation,
    account,
  });
  if (!canUseInstallation) {
    throw forbidden("User does not have access to GitHub installation");
  }

  const octokit = await getInstallationOctokit(installation);

  invariant(octokit, "Octokit not found");

  const ghRepo = await getOrCreateGithubRepository({
    octokit,
    repo: props.repo,
    owner: props.owner,
  });

  const name = await resolveProjectName({
    name: ghRepo.name,
    accountId: account.id,
  });

  const project = await insertProject({
    actor: props.creator,
    name,
    accountId: account.id,
    repository: {
      provider: "github",
      id: ghRepo.id,
      name: `${props.owner}/${props.repo}`,
    },
  });

  await notifyProjectCreation({
    project,
    email: props.creator.user.email,
    account,
    source: "GitHub",
  });

  return project;
}

const getOrCreateGitlabProject = async (props: {
  account: Account;
  gitlabProjectId: string;
}): Promise<GitlabProject> => {
  const client = await getGitlabClientFromAccount(props.account, {
    mode: "manual",
  });
  invariant(client, "Gitlab client not found");

  const glProject = await client.Projects.show(Number(props.gitlabProjectId));

  if (!("default_branch" in glProject)) {
    throw badUserInput(
      `GitLab user behinds the specified access token should have a "developer" role at minimum.`,
    );
  }

  const [gitlabProject] = await GitlabProject.query()
    .insert([
      {
        ...formatGlProject(glProject),
        baseUrl: getGitlabBaseUrl(props.account),
      },
    ])
    .onConflict(["baseUrl", "gitlabId"])
    .merge([
      "name",
      "path",
      "pathWithNamespace",
      "visibility",
      "defaultBranch",
      "webUrl",
      "updatedAt",
    ])
    .returning("*");
  invariant(gitlabProject, "Failed to upsert GitLab project");
  return gitlabProject;
};

const importGitlabProject = async (props: {
  accountSlug: string;
  creator: AuthSessionPayload;
  gitlabProjectId: string;
}) => {
  const account = await Account.query()
    .findOne({ slug: props.accountSlug })
    .throwIfNotFound();

  const permissions = await account.$getPermissions(props.creator);
  if (!permissions.includes("admin")) {
    throw forbidden();
  }

  invariant(account.gitlabAccessToken, "Gitlab access token is missing");

  const glProject = await getOrCreateGitlabProject({
    account,
    gitlabProjectId: props.gitlabProjectId,
  });

  const name = await resolveProjectName({
    name: glProject.path,
    accountId: account.id,
  });

  const project = await insertProject({
    actor: props.creator,
    name,
    accountId: account.id,
    repository: {
      provider: "gitlab",
      id: glProject.id,
      name: glProject.pathWithNamespace,
    },
  });

  await notifyProjectCreation({
    project,
    email: props.creator.user.email,
    account,
    source: "GitLab",
  });

  return project;
};

/**
 * Resolve an Origin repository the account's installation reaches. The account
 * only sees repositories through its installation, so a repository outside of
 * it is not the account's to link.
 */
async function getAccountOriginRepository(props: {
  account: Account;
  originRepositoryId: string;
}): Promise<OriginRepository> {
  if (!props.account.originInstallationId) {
    throw badUserInput("The account has no Grok Origin installation");
  }
  if (!isValidPgBigInt(props.originRepositoryId)) {
    throw badUserInput("Grok Origin repository not found");
  }
  const repository = await OriginRepository.query()
    .findById(props.originRepositoryId)
    .where({ originInstallationId: props.account.originInstallationId });
  if (!repository) {
    throw badUserInput("Grok Origin repository not found");
  }
  return repository;
}

const importOriginProject = async (props: {
  accountSlug: string;
  creator: AuthSessionPayload;
  originRepositoryId: string;
}) => {
  const account = await Account.query()
    .findOne({ slug: props.accountSlug })
    .throwIfNotFound();

  const permissions = await account.$getPermissions(props.creator);
  if (!permissions.includes("admin")) {
    throw forbidden();
  }

  const repository = await getAccountOriginRepository({
    account,
    originRepositoryId: props.originRepositoryId,
  });

  const name = await resolveProjectName({
    name: repository.name,
    accountId: account.id,
  });

  const project = await insertProject({
    actor: props.creator,
    name,
    accountId: account.id,
    repository: {
      provider: "origin",
      id: repository.id,
      name: repository.fullName,
    },
  });

  await notifyProjectCreation({
    project,
    email: props.creator.user.email,
    account,
    source: "Grok Origin",
  });

  return project;
};

function toGraphQLDeploymentAuth(
  deploymentAuth: Project["deploymentAuth"],
): IDeploymentAuth {
  switch (deploymentAuth) {
    case "public":
      return IDeploymentAuth.Public;
    case "domain-private":
      return IDeploymentAuth.DomainPrivate;
    case "private":
      return IDeploymentAuth.Private;
    default:
      assertNever(deploymentAuth);
  }
}

function fromGraphQLDeploymentAuth(
  deploymentAuth: IDeploymentAuth,
): Project["deploymentAuth"] {
  switch (deploymentAuth) {
    case IDeploymentAuth.Public:
      return "public";
    case IDeploymentAuth.DomainPrivate:
      return "domain-private";
    case IDeploymentAuth.Private:
      return "private";
    default:
      assertNever(deploymentAuth);
  }
}

function fromGraphQLBuildStatus(status: IBuildStatus): BuildAggregatedStatus {
  switch (status) {
    case IBuildStatus.Accepted:
      return "accepted";
    case IBuildStatus.Rejected:
      return "rejected";
    case IBuildStatus.NoChanges:
      return "no-changes";
    case IBuildStatus.ChangesDetected:
      return "changes-detected";
    case IBuildStatus.Pending:
      return "pending";
    case IBuildStatus.Progress:
      return "progress";
    case IBuildStatus.Aborted:
      return "aborted";
    case IBuildStatus.Expired:
      return "expired";
    case IBuildStatus.Error:
      return "error";
    default:
      assertNever(status);
  }
}

function fromGraphQLIgnoredChangesOrderBy(
  orderBy: IIgnoredChangesOrderBy,
): IgnoredChangesOrder {
  switch (orderBy) {
    case IIgnoredChangesOrderBy.IgnoredAtAsc:
      return { key: "ignoredAt", direction: "asc" };
    case IIgnoredChangesOrderBy.IgnoredAtDesc:
      return { key: "ignoredAt", direction: "desc" };
    case IIgnoredChangesOrderBy.OccurrencesAsc:
      return { key: "occurrences", direction: "asc" };
    case IIgnoredChangesOrderBy.OccurrencesDesc:
      return { key: "occurrences", direction: "desc" };
    case IIgnoredChangesOrderBy.LastSeenAsc:
      return { key: "lastSeen", direction: "asc" };
    case IIgnoredChangesOrderBy.LastSeenDesc:
      return { key: "lastSeen", direction: "desc" };
    default:
      assertNever(orderBy);
  }
}

export const resolvers: IResolvers = {
  ProjectCustomDomain: {
    pendingReason: (projectDomain) => {
      if (projectDomain.status !== "pending") {
        return null;
      }
      // CloudFront will not create the tenant until the domain resolves to it,
      // so a tenant is itself the proof that DNS is done.
      return projectDomain.cloudfrontTenantId
        ? IProjectCustomDomainPendingReason.Certificate
        : IProjectCustomDomainPendingReason.Dns;
    },
  },
  Project: {
    buildsCount: async (project, _args, ctx) => {
      return ctx.loaders.ProjectBuildsCountByProjectId.load(project.id);
    },
    diffConfig: (project) => project.$getDiffConfig(),
    ignoreConfig: (project) => {
      return project.$getIgnoreConfig();
    },
    latestAutoApprovedBuild: async (project) => {
      const latestAutoApprovedBuild = await Build.query()
        .where("projectId", project.id)
        .where("type", "reference")
        .orderBy([
          { column: "createdAt", order: "desc" },
          { column: "number", order: "desc" },
        ])
        .first();
      return latestAutoApprovedBuild ?? null;
    },
    latestBuild: async (project, _args, ctx) => {
      return ctx.loaders.LatestProjectBuild.load(project.id);
    },
    latestProductionDeployment: async (project, _args, ctx) => {
      return ctx.loaders.LatestProductionDeploymentByProject.load(project.id);
    },
    builds: async (project, { first, after, filters }) => {
      const query = queryBuilds({
        projectId: project.id,
        filters: await resolveBuildsFilters({
          projectId: project.id,
          filters: {
            name: filters?.name,
            type: filters?.type as BuildType[] | null | undefined,
            status: filters?.status?.map(fromGraphQLBuildStatus),
            author: filters?.author,
            search: filters?.search,
          },
        }),
      });

      // Fetch one extra row to know if there is a next page instead of
      // running an expensive `count(*)` on every page.
      const rows = await query
        .clone()
        .orderBy([
          { column: "createdAt", order: "desc" },
          { column: "number", order: "desc" },
        ])
        .offset(after)
        .limit(first + 1);

      const hasNextPage = rows.length > first;
      const edges = hasNextPage ? rows.slice(0, first) : rows;

      return {
        pageInfo: {
          hasNextPage,
          isEmpty: after === 0 && edges.length === 0,
          // Counting builds is expensive on large projects, only pay for it
          // when the field is requested (graphql-js invokes function
          // properties lazily in its default resolver).
          totalCount: (() => query.resultSize()) as unknown as number,
        },
        edges,
      };
    },
    build: async (project, args, ctx) => {
      const build = await Build.query().findOne({
        projectId: project.id,
        number: args.number,
      });

      if (!build) {
        return null;
      }

      ctx.loaders.Build.prime(build.id, build);

      return build;
    },
    test: async (project, args, ctx) => {
      const parsed = safeParseTestId(args.id);
      if (!parsed) {
        return null;
      }
      const { testId, projectName } = parsed;
      if (project.name.toUpperCase() !== projectName) {
        return null;
      }
      const test = await ctx.loaders.Test.load(testId);
      if (!test) {
        return null;
      }
      if (test.projectId !== project.id) {
        return null;
      }
      return test;
    },
    ignoredChanges: async (project, { first, after, orderBy }) => {
      const result = await queryIgnoredChanges({
        projectId: project.id,
        orderBy: fromGraphQLIgnoredChangesOrderBy(orderBy),
        after,
        first,
      });
      return paginateResult({
        result: {
          total: result.total,
          results: result.results.map((row) => ({ project, ...row })),
        },
        first,
        after,
      });
    },
    tests: async (project, { first, after, period, filters }, ctx) => {
      const result = await queryActiveTests({
        projectIds: [project.id],
        period,
        filters: filters ?? null,
        after,
        first,
      });
      primeActiveTestMetrics({
        loaders: ctx.loaders,
        results: result.results,
        period,
      });
      return paginateResult({ result, first, after });
    },
    deployments: async (project, { first, after, filters }) => {
      const query = queryDeployments({
        projectId: project.id,
        filters: filters ?? {},
      });
      // Argos no longer serves the deployments it hosts.
      if (!project.deploymentEnabled) {
        query.whereNotNull("externalUrl");
      }
      const result = await query.range(after, after + first - 1);

      return paginateResult({ result, first, after });
    },
    domain: async (project, _args, ctx) => {
      if (!project.deploymentEnabled) {
        return null;
      }
      const domain =
        await ctx.loaders.ProductionInternalProjectDomainByProject.load(
          project.id,
        );
      return domain?.domain ?? null;
    },
    customDomains: async (project, _args, ctx) => {
      if (!project.deploymentEnabled) {
        return [];
      }
      return ctx.loaders.CustomProjectDomainsByProject.load(project.id);
    },
    customDomainsAvailability: async (project, _args, ctx) => {
      const account = await ctx.loaders.Account.load(project.accountId);
      invariant(account, "Account not found");
      const availability = await getAccountCustomDomainsAvailability(account);
      return availability as ICustomDomainsAvailability;
    },
    permissions: async (project, _args, ctx) => {
      const permissions = await project.$getPermissions(ctx.auth);
      return permissions as IProjectPermission[];
    },
    account: async (project, _args, ctx) => {
      const account = await ctx.loaders.Account.load(project.accountId);
      invariant(account, "Account not found");
      return account;
    },
    githubIpAllowListBlock: async (project, _args, ctx) => {
      if (!project.githubRepositoryId) {
        return null;
      }
      const permissions = await project.$getPermissions(ctx.auth);
      if (!permissions.includes("view_settings")) {
        return null;
      }
      const installation =
        await ctx.loaders.GithubRepositoryBestInstallation.load(
          project.githubRepositoryId,
        );
      if (!installation?.ipAllowListBlockedAt) {
        return null;
      }
      return {
        staticIp: await checkInstallationUsesProxy(installation),
        staticIpAddresses: getStaticIpAddresses(),
      };
    },
    repository: async (project, _args, ctx) => {
      if (project.githubRepositoryId) {
        return ctx.loaders.GithubRepository.load(project.githubRepositoryId);
      }
      if (project.gitlabProjectId) {
        return ctx.loaders.GitlabProject.load(project.gitlabProjectId);
      }
      if (project.originRepositoryId) {
        return ctx.loaders.OriginRepository.load(project.originRepositoryId);
      }
      return null;
    },
    defaultBaseBranch: async (project) => {
      return project.$getDefaultBaseBranch();
    },
    customDefaultBaseBranch: (project) => {
      return project.defaultBaseBranch;
    },
    autoApprovedBranchGlob: async (project) => {
      return project.$getAutoApprovedBranchGlob();
    },
    customAutoApprovedBranchGlob: (project) => {
      return project.autoApprovedBranchGlob;
    },
    deploymentProductionBranchGlob: async (project) => {
      return project.$getDeploymentProductionBranchGlob();
    },
    customDeploymentProductionBranchGlob: (project) => {
      return project.deploymentProdBranchGlob;
    },
    deploymentAuth: (project) => {
      return toGraphQLDeploymentAuth(project.deploymentAuth);
    },
    public: async (project, _args, ctx) => {
      project.githubRepository = project.githubRepositoryId
        ? await ctx.loaders.GithubRepository.load(project.githubRepositoryId)
        : null;
      return project.$checkIsPublic();
    },
    currentPeriodScreenshots: async (project, _args, ctx) => {
      const account = await ctx.loaders.Account.load(project.accountId);
      invariant(account, "Account not found");
      const manager = account.$getSubscriptionManager();
      return manager.getCurrentPeriodScreenshots({
        projectId: project.id,
      });
    },
    totalScreenshots: async (project) => {
      return Screenshot.query()
        .joinRelated("screenshotBucket")
        .where("screenshotBucket.projectId", project.id)
        .resultSize();
    },
    slug: async (project, _args, ctx) => {
      const account = await ctx.loaders.Account.load(project.accountId);
      invariant(account, "Account not found");
      return `${account.slug}/${project.name}`;
    },
    buildNames: async (project) => {
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      return getProjectBuildNames({ projectId: project.id, since });
    },
    pullRequestAuthors: async (project) => {
      if (!project.githubRepositoryId) {
        return [];
      }
      const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
      return getProjectPullRequestAuthors({
        githubRepositoryId: project.githubRepositoryId,
        since,
      });
    },
    members: (project, _args, ctx) => getProjectMemberAccounts(project.id, ctx),
    contributors: async (project, args, ctx) => {
      const { first, after } = args;
      if (!ctx.auth) {
        throw unauthenticated();
      }

      // Shared with the REST API.
      const result = await queryProjectContributors({
        projectId: project.id,
        currentUserId: ctx.auth.user.id,
      }).range(after, after + first - 1);

      return paginateResult({ result, first, after });
    },
    automationRules: async (project, args, ctx) => {
      const { first, after } = args;
      // Their actions name channels, members and outside addresses: the same
      // administrator's view as the REST API and `Query.automationRule`.
      const permissions = await project.$getPermissions(ctx.auth);
      if (!permissions.includes("admin")) {
        return null;
      }

      // Paused rules too: the list is where they are resumed.
      const result = await queryAutomationRules({
        projectId: project.id,
      }).range(after, after + first - 1);

      return paginateResult({
        result,
        first,
        after,
      });
    },
  },
  Query: {
    project: async (_root, args, ctx) => {
      const project = await Project.queryNotDeleted()
        .joinRelated("account")
        .findOne({
          "account.slug": args.accountSlug,
          "projects.name": args.projectName,
        });

      if (!project) {
        return null;
      }

      ctx.loaders.Project.prime(project.id, project);

      const permissions = await project.$getPermissions(ctx.auth);

      if (!permissions.includes("view")) {
        const account = await ctx.loaders.Account.load(project.accountId);
        invariant(account, "Account not found");
        await assertTeamAuthMethodSatisfied(account, ctx.auth);
        return null;
      }

      return project;
    },
    projectById: async (_root, args, ctx) => {
      if (!isValidPgBigInt(args.id)) {
        return null;
      }

      const project = await Project.queryNotDeleted()
        .joinRelated("account")
        .findById(args.id);

      if (!project) {
        return null;
      }

      ctx.loaders.Project.prime(project.id, project);

      const permissions = await project.$getPermissions(ctx.auth);

      if (!permissions.includes("view")) {
        const account = await ctx.loaders.Account.load(project.accountId);
        invariant(account, "Account not found");
        await assertTeamAuthMethodSatisfied(account, ctx.auth);
        return null;
      }

      return project;
    },
  },
  ProjectContributor: {
    user: async (projectUser, _args, ctx) => {
      const account = await ctx.loaders.AccountFromRelation.load({
        userId: projectUser.userId,
      });
      invariant(account, "Account not found");
      return account;
    },
    project: async (projectUser, _args, ctx) => {
      const project = await ctx.loaders.Project.load(projectUser.projectId);
      invariant(project, "Project not found");
      return project;
    },
    level: (projectUser) => projectUser.userLevel as IProjectUserLevel,
  },
  Mutation: {
    createProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const account = await Account.query()
        .findOne({ slug: args.input.accountSlug })
        .throwIfNotFound();

      try {
        return await createProjectService({
          account,
          auth: ctx.auth,
          name: args.input.name,
          source: null,
        });
      } catch (error) {
        // Map the shared service's errors onto this API's GraphQL error
        // contract, keying on the error code rather than the HTTP status: a
        // 400 does not necessarily concern the name.
        if (
          error instanceof HTTPError &&
          error.code === "PROJECT_NAME_INVALID"
        ) {
          throw badUserInput(error.message, {
            field: "name",
            code: error.code,
          });
        }
        throw toGraphQLError(error);
      }
    },
    importGithubProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      return importGithubProject({
        accountSlug: args.input.accountSlug,
        repo: args.input.repo,
        owner: args.input.owner,
        creator: ctx.auth,
        installationId: args.input.installationId,
      });
    },
    importOriginProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      if (!checkOriginEnabled(ctx.auth.user)) {
        throw forbidden();
      }
      return importOriginProject({
        accountSlug: args.input.accountSlug,
        originRepositoryId: args.input.originRepositoryId,
        creator: ctx.auth,
      });
    },
    importGitlabProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      return importGitlabProject({
        accountSlug: args.input.accountSlug,
        gitlabProjectId: args.input.gitlabProjectId,
        creator: ctx.auth,
      });
    },
    updateProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const project = await loadProjectById(args.input.id);
        // Shared with the REST API — same admin check, same validation.
        return await updateProjectService({
          project,
          auth: ctx.auth,
          input: {
            name: args.input.name ?? undefined,
            defaultBaseBranch: args.input.defaultBaseBranch,
            autoApprovedBranchGlob: args.input.autoApprovedBranchGlob,
            autoApprovalEnabled: args.input.autoApprovalEnabled ?? undefined,
            deploymentProductionBranchGlob:
              args.input.deploymentProductionBranchGlob,
            private: args.input.private,
            summaryCheck: args.input.summaryCheck ?? undefined,
            awaitingReviewStatus: args.input.awaitingReviewStatus ?? undefined,
            defaultUserLevel: args.input.defaultUserLevel,
            ignoreConfig:
              args.input.ignoreConfig === undefined
                ? undefined
                : args.input.ignoreConfig
                  ? {
                      enabled: args.input.ignoreConfig.enabled,
                      autoIgnore: args.input.ignoreConfig.autoIgnore ?? null,
                    }
                  : null,
            diffConfig:
              args.input.diffConfig &&
              fromGraphQLDiffConfigInput(args.input.diffConfig),
            deploymentEnabled: args.input.deploymentEnabled ?? undefined,
            deploymentAuth: args.input.deploymentAuth
              ? fromGraphQLDeploymentAuth(args.input.deploymentAuth)
              : undefined,
            githubDeploymentEnabled:
              args.input.githubDeploymentEnabled ?? undefined,
            githubActionsOidcEnabled:
              args.input.githubActionsOidcEnabled ?? undefined,
            tokenlessAuthEnabled: args.input.tokenlessAuthEnabled ?? undefined,
          },
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    linkGithubRepository: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      }).then((project) => project.$fetchGraph("account"));

      const installation = await GithubInstallation.query()
        .findOne({ githubId: args.input.installationId })
        .throwIfNotFound();

      const canUseInstallation = await checkUserCanUseInstallation({
        userAccount: ctx.auth.account,
        installation,
        account: project.account,
      });
      if (!canUseInstallation) {
        throw forbidden("User does not have access to GitHub installation");
      }

      const octokit = await getInstallationOctokit(installation);

      invariant(octokit, "Octokit not found");

      const ghRepo = await getOrCreateGithubRepository({
        octokit,
        owner: args.input.owner,
        repo: args.input.repo,
      });

      return linkProjectRepository({
        project,
        actor: ctx.auth,
        repository: {
          provider: "github",
          id: ghRepo.id,
          name: `${args.input.owner}/${args.input.repo}`,
        },
      });
    },
    unlinkGithubRepository: async (_root, args, ctx) => {
      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      });

      return unlinkProjectRepository({
        project,
        actor: assertAuth(ctx.auth),
        provider: "github",
      });
    },
    linkGitlabProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      }).then((project) => project.$fetchGraph("account"));

      invariant(
        project.account.gitlabAccessToken,
        "Gitlab access token is missing",
      );

      const gitlabProject = await getOrCreateGitlabProject({
        account: project.account,
        gitlabProjectId: args.input.gitlabProjectId,
      });

      return linkProjectRepository({
        project,
        actor: ctx.auth,
        repository: {
          provider: "gitlab",
          id: gitlabProject.id,
          name: gitlabProject.pathWithNamespace,
        },
      });
    },
    unlinkGitlabProject: async (_root, args, ctx) => {
      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      });

      return unlinkProjectRepository({
        project,
        actor: assertAuth(ctx.auth),
        provider: "gitlab",
      });
    },
    linkOriginRepository: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      if (!checkOriginEnabled(ctx.auth.user)) {
        throw forbidden();
      }

      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      }).then((project) => project.$fetchGraph("account"));

      const repository = await getAccountOriginRepository({
        account: project.account,
        originRepositoryId: args.input.originRepositoryId,
      });

      return linkProjectRepository({
        project,
        actor: ctx.auth,
        repository: {
          provider: "origin",
          id: repository.id,
          name: repository.fullName,
        },
      });
    },
    unlinkOriginRepository: async (_root, args, ctx) => {
      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      });

      return unlinkProjectRepository({
        project,
        actor: assertAuth(ctx.auth),
        provider: "origin",
      });
    },
    transferProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const [project, targetAccount] = await Promise.all([
          loadProjectById(args.input.id),
          loadAccountById(args.input.targetAccountId),
        ]);
        // Shared with the REST API — same admin checks on both sides of the
        // move, same name validation.
        return await transferProjectService({
          project,
          auth: ctx.auth,
          targetAccount,
          name: args.input.name,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    deleteProject: async (_root, args, ctx) => {
      // A project that is gone — never existed, or already deleted — answers
      // the same way, so a double submit does not send a second notification.
      const project = await Project.queryNotDeleted()
        .findById(args.id)
        .select("id");
      if (!project) {
        return true;
      }
      await deleteProject({ id: args.id, auth: ctx.auth });
      return true;
    },
    updateProjectPrComment: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const project = await loadProjectById(args.input.projectId);
        return await updateProjectService({
          project,
          auth: ctx.auth,
          input: { prCommentEnabled: args.input.enabled },
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    addOrUpdateProjectContributor: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const project = await loadProjectById(args.input.projectId);
        // Shared with the REST API — same admin check, same idempotence.
        return await addOrUpdateProjectContributor({
          project,
          auth: ctx.auth,
          userAccountId: args.input.userAccountId,
          level: args.input.level,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    updateProjectDomain: async (_root, args, ctx) => {
      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      });

      let result;
      try {
        invariant(
          ctx.auth,
          "An anonymous viewer got admin access to a project",
        );
        result = await upsertProductionInternalProjectDomain({
          project,
          actor: ctx.auth,
          domain: args.input.domain,
        });
      } catch (error: unknown) {
        if (error instanceof HTTPError) {
          if (error.code === "PROJECT_DOMAIN_INVALID") {
            throw badUserInput("Invalid domain", {
              field: "domain",
              code: error.code,
            });
          }

          if (error.code === "PROJECT_DOMAIN_INTERNAL_SLUG") {
            throw badUserInput("Domain already in use", {
              field: "domain",
              code: error.code,
            });
          }
        }

        if (isUniqueViolationError(error)) {
          throw badUserInput("Domain already in use", { field: "domain" });
        }

        throw toGraphQLError(error);
      }

      ctx.loaders.ProductionInternalProjectDomainByProject.clear(
        project.id,
      ).prime(project.id, result.projectDomain);

      await Promise.all(
        [result.previousAlias, result.nextAlias]
          .filter((alias): alias is string => Boolean(alias))
          .map((alias) => invalidateDeploymentCache(alias)),
      );

      return project;
    },
    addProjectCustomDomain: async (_root, args, ctx) => {
      const project = await getAdminProject({
        id: args.input.projectId,
        auth: ctx.auth,
      });

      await assertCustomDomainsAccess(project, ctx);

      const actor = assertAuth(ctx.auth);
      try {
        const projectDomain = await addCustomDomain({
          projectId: project.id,
          domain: args.input.domain,
        });
        // After the fact: adding a domain provisions CloudFront, which no
        // transaction rolls back.
        await recordAuditTrail({
          actor,
          action: "project.custom_domain_added",
          accountId: project.accountId,
          projectId: project.id,
          data: { domain: projectDomain.domain },
        });
        ctx.loaders.CustomProjectDomainsByProject.clear(project.id);
        return project;
      } catch (error: unknown) {
        throw toCustomDomainUserInputError(error);
      }
    },
    checkProjectCustomDomain: async (_root, args, ctx) => {
      const { project, projectDomain } = await getAdminCustomDomain(
        args.input.projectCustomDomainId,
        ctx,
      );

      await assertCustomDomainsAccess(project, ctx);

      try {
        const updated = await reconcileCustomDomain(projectDomain);
        ctx.loaders.CustomProjectDomainsByProject.clear(project.id);
        return updated;
      } catch (error: unknown) {
        throw toCustomDomainUserInputError(error);
      }
    },
    removeProjectCustomDomain: async (_root, args, ctx) => {
      const { project, projectDomain } = await getAdminCustomDomain(
        args.input.projectCustomDomainId,
        ctx,
      );

      // Not gated on the plan: a lapsed account must still be able to clean up.
      await removeCustomDomain(projectDomain);
      const actor = assertAuth(ctx.auth);
      await recordAuditTrail({
        actor,
        action: "project.custom_domain_removed",
        accountId: project.accountId,
        projectId: project.id,
        data: { domain: projectDomain.domain },
      });
      ctx.loaders.CustomProjectDomainsByProject.clear(project.id);
      return project;
    },
    removeContributorFromProject: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const project = await loadProjectById(args.input.projectId);
        // Shared with the REST API — admins can remove anyone, anyone can
        // remove themselves.
        return await removeProjectContributor({
          project,
          auth: ctx.auth,
          userAccountId: args.input.userAccountId,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
  },
};

async function getAdminCustomDomain(
  projectCustomDomainId: string,
  ctx: Context,
): Promise<{ project: Project; projectDomain: ProjectDomain }> {
  if (!isValidPgBigInt(projectCustomDomainId)) {
    throw invalidId();
  }
  const projectDomain = await ProjectDomain.query()
    .findById(projectCustomDomainId)
    .throwIfNotFound();
  const project = await getAdminProject({
    id: projectDomain.projectId,
    auth: ctx.auth,
  });
  return { project, projectDomain };
}

async function assertCustomDomainsAccess(
  project: Project,
  ctx: Context,
): Promise<void> {
  const account = await ctx.loaders.Account.load(project.accountId);
  invariant(account, "Account not found");
  const hasAccess = await checkHasAccessToCustomDomains(account);
  if (!hasAccess) {
    throw forbidden("Custom domains require a paid plan");
  }
}

function toCustomDomainUserInputError(error: unknown): unknown {
  if (error instanceof HTTPError && error.code) {
    switch (error.code) {
      case "PROJECT_DOMAIN_INVALID":
      case "PROJECT_DOMAIN_RESERVED":
      case "PROJECT_DOMAIN_ALREADY_USED":
      case "PROJECT_DOMAIN_UNAVAILABLE":
        return badUserInput(error.message, {
          field: "domain",
          code: error.code,
        });
    }
  }
  if (isUniqueViolationError(error)) {
    return badUserInput("Domain already in use", { field: "domain" });
  }
  return error;
}
