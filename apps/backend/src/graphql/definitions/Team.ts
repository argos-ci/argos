import {
  TeamAuthMethodSchema,
  type TeamAuthMethod,
} from "@argos/schemas/team-auth-method";
import { invariant } from "@argos/util/invariant";
import { omitUndefinedValues } from "@argos/util/omitUndefinedValues";
import { captureException } from "@sentry/node";
import gqlTag from "graphql-tag";
import type { TransactionOrKnex } from "objection";

import { getAvatarColor } from "@/account/avatar";
import {
  removeAccountAvatar,
  setAccountAvatarFromUpload,
} from "@/account/custom-avatar";
import {
  checkIsDomainAvatarPending,
  teamAvatarJob,
} from "@/account/domain-avatar";
import {
  getAuditChanges,
  recordAuditTrail,
  recordAuditTrails,
  type AuditActor,
} from "@/audit-log/record";
import { startSession } from "@/auth/login";
import { getAuthMethodForTeam, type AuthViewer } from "@/auth/payload";
import {
  checkHasAccessToSAML,
  getTeamSamlPublicValues,
  parseIdpMetadataXml,
  parseSamlSigningCertificate,
} from "@/auth/saml";
import {
  checkAccountBelongsToTeam,
  checkTeamAuthMethodAvailable,
} from "@/auth/team-auth-method";
import config from "@/config";
import { transaction } from "@/database";
import {
  Account,
  checkIsActiveSubscriptionStatus,
  GithubAccountMember,
  GithubInstallation,
  Team,
  TeamDomain,
  TeamInvite,
  TeamSamlConfig,
  TeamUser,
  UserEmail,
  type User,
} from "@/database/models";
import {
  getOrCreateUserByVerifiedEmail,
  parseTeamName,
} from "@/database/services/account";
import {
  checkCanBillAddOns,
  checkIsYearlyPlan,
} from "@/database/services/add-ons";
import { encryptDeterministic } from "@/database/services/encrypt";
import { getIsEnterpriseOfferShown } from "@/database/services/enterprise-offer";
import { setMonthlyReportSubscription } from "@/database/services/monthly-report";
import { createTeamAccount } from "@/database/services/team";
import {
  addTeamDomain,
  enableTeamDomainAutoJoin,
  getAutoInvitesForUser,
  hasAutoInviteForTeam,
  removeTeamDomain,
  type AutoInvite,
} from "@/database/services/team-domain";
import {
  AlreadyTeamMembersError,
  cancelTeamInvite,
  inviteTeamMembers,
  queryTeamInvites,
} from "@/database/services/team-invite";
import {
  deleteTeamMembership,
  loadAccountById,
  queryTeamMembers,
  recordMembersJoined,
  removeTeamMember,
  resetTeamInviteLink,
  setTeamDefaultUserLevel,
  setTeamMemberLevel,
  type TeamMembersOrder,
} from "@/database/services/team-member";
import { formatDiscordLink, notifyDiscord } from "@/discord";
import { getAppOctokit, getInstallationOctokit } from "@/github/client";
import {
  checkInstallationUsesProxy,
  getStaticIpAddresses,
} from "@/github/static-ip";
import {
  createStripeCheckoutSession,
  createStripeTrialSubscription,
  getCustomerIdFromUserAccount,
  getStripeProPlanOrThrow,
  stripe,
  TRIAL_DAYS,
} from "@/stripe";
import { sanitizeEmail } from "@/util/email";

import {
  ITeamAuthMethod,
  ITeamMembersOrderBy,
  type IResolvers,
  type ITeamDefaultUserLevel,
  type ITeamMemberResolvers,
  type ITeamUserLevel,
} from "../__generated__/resolver-types";
import {
  deleteAccount,
  getAccountWithPermission,
  getAdminAccount,
} from "../services/account";
import {
  checkUserHasAccessToInstallation,
  getOrCreateGithubAccount,
  importOrgMembers,
} from "../services/github";
import {
  badUserInput,
  forbidden,
  notFound,
  toGraphQLError,
  unauthenticated,
} from "../util";
import { commonAccountResolvers } from "./Account";
import { paginateResult } from "./PageInfo";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum TeamMembersOrderBy {
    DATE
    NAME_ASC
    NAME_DESC
  }

  type Team implements Node & Account {
    id: ID!
    createdAt: DateTime!
    stripeCustomerId: String
    stripeClientReferenceId: String!
    consumptionRatio: Float!
    currentPeriodScreenshots: ScreenshotsCount!
    additionalScreenshotsCost: Float!
    includedScreenshots: Int!
    slug: String!
    name: String
    periodStartDate: DateTime
    periodEndDate: DateTime
    plan: Plan
    subscription: AccountSubscription
    subscriptionStatus: AccountSubscriptionStatus
    canExtendTrial: Boolean!
    permissions: [AccountPermission!]!
    projects(after: Int = 0, first: Int = 30): ProjectConnection!
    tests(
      after: Int = 0
      first: Int = 30
      period: MetricsPeriod!
      filters: TestsFilterInput
    ): TestConnection!
    avatar: AccountAvatar!
    """
    Whether the avatar was set on Argos, uploaded or taken from the team's
    email domain, rather than inferred from GitHub or drawn from its initial.
    """
    hasCustomAvatar: Boolean!
    "Whether the icon Argos looks up from the creator's email domain may still arrive"
    avatarPending: Boolean!
    hasForcedPlan: Boolean!
    gitlabAccessToken: String
    gitlabBaseUrl: String
    glNamespaces: GlApiNamespaceConnection
    slackInstallation: SlackInstallation
    msTeamsWebhooks: [MsTeamsWebhook!]!
    discordWebhooks: [DiscordWebhook!]!
    githubAccount: GithubAccount
    originInstallation: OriginInstallation
    originInstallUrl: String
    metrics(input: AccountMetricsInput!): AccountMetrics!
    meteredSpendLimitByPeriod: Int
    blockWhenSpendLimitIsReached: Boolean!
    invoices(after: Int = 0, first: Int = 20): InvoiceConnection!
    upcomingInvoice: UpcomingInvoice
    """
    The latest invoice the account still owes, which holds back a new
    subscription until it is paid. Null for who does not manage billing.
    """
    unpaidInvoice: Invoice
    "Whether the Billing page offers the team an Enterprise plan: it is on Pro, billed monthly at list prices with no discount, and its current or previous billing period came to $1,500 or more before tax, euros converted at a fixed rate. Always false for members who cannot manage billing."
    showEnterpriseOffer: Boolean!

    me: TeamMember
    members(
      after: Int = 0
      first: Int = 30
      "Search members by their name, slug or email"
      search: String
      "Filter members by their user level"
      levels: [TeamUserLevel!]
      "Filter members that are part of the GitHub SSO (true) or not (false). Only works when SSO is activated."
      sso: Boolean
      "Order members by"
      orderBy: TeamMembersOrderBy = DATE
    ): TeamMemberConnection!
    membersCount: Int!
    ownersCount: Int!
    last30DaysScreenshots: Int!
    lastBuildDate: DateTime
    githubMembers(
      after: Int = 0
      first: Int = 30
      "Search members by their GitHub login"
      search: String
      "Filter members that are part of the team (true) or not (false)"
      isTeamMember: Boolean
    ): TeamGithubMemberConnection
    invites(
      after: Int = 0
      first: Int = 30
      "Search members by their email"
      search: String
    ): TeamInviteConnection
    inviteLink: String
    teamDomains: [TeamDomain!]!
    ssoGithubAccount: GithubAccount
    samlSso: TeamSamlConfig
    samlPurchased: Boolean!
    "Sign-in method members must use to reach the team, or null when any method works. Only for admins."
    enforcedAuthMethod: TeamAuthMethod
    "The method a team can require that the current request meets: Google and GitHub count only with the team's own accounts"
    viewerAuthMethod: TeamAuthMethod
    "Whether Argos reaches GitHub from its static IP addresses for this team"
    staticIpEnabled: Boolean!
    "Argos's static IP addresses, for the team to add to its GitHub IP allow list"
    staticIpAddresses: [String!]!
    samlSpEntityId: String!
    samlAcsUrl: String!
    samlMetadataUrl: String!
    samlSsoUrl: String!
    defaultUserLevel: TeamDefaultUserLevel!
    githubLightInstallation: GithubInstallation
  }

  type TeamSamlConfig {
    id: ID!
    idpEntityId: String!
    ssoUrl: String!
    signingCertificate: String!
    enabled: Boolean!
  }

  enum TeamAuthMethod {
    google
    github
    saml
  }

  input SetTeamEnforcedAuthMethodInput {
    teamAccountId: ID!
    "Sign-in method to require from members, or null to accept any method"
    authMethod: TeamAuthMethod
  }

  input ConfigureTeamSamlInput {
    teamAccountId: ID!
    idpEntityId: String
    ssoUrl: String
    signingCertificate: String
    enabled: Boolean
  }

  input ImportTeamSamlMetadataInput {
    teamAccountId: ID!
    metadataXml: String!
  }

  type TeamSamlTestResult {
    ok: Boolean!
    message: String!
  }

  input TestTeamSamlConnectionInput {
    teamAccountId: ID!
  }

  enum TeamDefaultUserLevel {
    member
    contributor
  }

  enum TeamUserLevel {
    owner
    "A member who also manages billing"
    billing
    member
    contributor
  }

  type TeamMemberConnection implements Connection {
    pageInfo: PageInfo!
    edges: [TeamMember!]!
  }

  type TeamMember implements Node {
    id: ID!
    user: User!
    level: TeamUserLevel!
    fromSSO: Boolean!
    "Whether the member has the monthly report on. It is only sent to the owners and billing members of a team on a usage-based plan."
    receivesMonthlyReport: Boolean!
  }

  type TeamGithubMemberConnection implements Connection {
    pageInfo: PageInfo!
    edges: [TeamGithubMember!]!
  }

  type TeamGithubMember implements Node {
    id: ID!
    githubAccount: GithubAccount!
    teamMember: TeamMember
  }

  type RemoveUserFromTeamPayload {
    teamMemberId: ID!
  }

  type TeamInvite implements Node {
    id: ID!
    email: String!
    team: Team!
    invitedBy: User!
    userLevel: TeamUserLevel!
    avatar: AccountAvatar!
    expired: Boolean!
  }

  type TeamInviteConnection implements Connection {
    pageInfo: PageInfo!
    edges: [TeamInvite!]!
  }

  type TeamDomain implements Node {
    id: ID!
    domain: String!
    team: Team!
  }

  type AutoInvite implements Node {
    id: ID!
    email: String!
    domain: String!
    team: Team!
  }

  type AcceptInvitePayload {
    team: Team!
  }

  type ExtendTrialResult {
    team: Team!
    redirectUrl: String!
  }

  input CreateTeamInput {
    name: String!
    "Domain to open the team to, so anyone with a verified address on it joins automatically. Refused if it is not one of the creator's verified company domains, so the team is never opened to a domain other than the one they were shown."
    autoJoinDomain: String
  }

  input LeaveTeamInput {
    teamAccountId: ID!
  }

  input RemoveUserFromTeamInput {
    teamAccountId: ID!
    userAccountId: ID!
  }

  input SetTeamMemberLevelInput {
    teamAccountId: ID!
    userAccountId: ID!
    level: TeamUserLevel!
  }

  input DeleteTeamInput {
    accountId: ID!
  }

  type CreateTeamResult {
    team: Team!
    redirectUrl: String!
  }

  type JoinTeamResult {
    team: Team!
    "Path to send the user to once they have joined: the team, or the welcome page first."
    redirectPath: String!
  }

  input EnableGitHubSSOOnTeamInput {
    teamAccountId: ID!
    ghInstallationId: Int!
  }

  input DisableGitHubSSOOnTeamInput {
    teamAccountId: ID!
  }

  input EnableSAMLSSOOnTeamInput {
    teamAccountId: ID!
  }

  input DisableSAMLSSOOnTeamInput {
    teamAccountId: ID!
  }

  input EnableStaticIpOnTeamInput {
    teamAccountId: ID!
  }

  input DisableStaticIpOnTeamInput {
    teamAccountId: ID!
  }

  input SetTeamDefaultUserLevelInput {
    teamAccountId: ID!
    level: TeamDefaultUserLevel!
  }

  input ResetInviteLinkInput {
    teamAccountId: ID!
  }

  input InviteMembersInput {
    teamAccountId: ID!
    members: [InviteMemberInput!]!
  }

  input InviteMemberInput {
    email: String!
    level: TeamUserLevel!
  }

  input AddTeamDomainInput {
    teamAccountId: ID!
    domain: String!
  }

  input RemoveTeamDomainInput {
    teamDomainId: ID!
  }

  input SetTeamAvatarInput {
    teamAccountId: ID!
    "The \`key\` of an upload holding the image: PNG, JPEG, WebP or GIF"
    uploadKey: String!
  }

  input RemoveTeamAvatarInput {
    teamAccountId: ID!
  }

  type ImportTeamSamlMetadataResult {
    idpEntityId: String!
    ssoUrl: String!
    signingCertificate: String!
  }

  input SetMonthlyReportSubscriptionInput {
    teamAccountId: ID!
    subscribed: Boolean!
  }

  extend type Query {
    "Get a invite (specific to a user) by its secret"
    invite(secret: String!): TeamInvite
    "Get a team invite (global to team) by its secret"
    teamInvite(secret: String!): Team
    "List all teams the authenticated user can join based on verified email domains"
    autoInvites: [AutoInvite!]!
  }

  extend type Mutation {
    "Create a team"
    createTeam(input: CreateTeamInput!): CreateTeamResult!
    "Leave a team"
    leaveTeam(input: LeaveTeamInput!): Boolean!
    "Remove a user from a team"
    removeUserFromTeam(
      input: RemoveUserFromTeamInput!
    ): RemoveUserFromTeamPayload!
    "Join a team (if the user has an invite)"
    joinTeam(teamAccountId: ID!): JoinTeamResult!
    "Accept an invite"
    acceptInvite(secret: String!): AcceptInvitePayload!
    "Accept a team invite"
    acceptTeamInvite(secret: String!): Team!
    "Set member level"
    setTeamMemberLevel(input: SetTeamMemberLevelInput!): TeamMember!
    "Delete team and all its projects"
    deleteTeam(input: DeleteTeamInput!): Boolean!
    "Enable GitHub SSO"
    enableGitHubSSOOnTeam(input: EnableGitHubSSOOnTeamInput!): Team!
    "Disable GitHub SSO"
    disableGitHubSSOOnTeam(input: DisableGitHubSSOOnTeamInput!): Team!
    "Enable SAML SSO"
    enableSAMLSSOOnTeam(input: EnableSAMLSSOOnTeamInput!): Team!
    "Disable SAML SSO"
    disableSAMLSSOOnTeam(input: DisableSAMLSSOOnTeamInput!): Team!
    "Enable Static IP"
    enableStaticIpOnTeam(input: EnableStaticIpOnTeamInput!): Team!
    "Disable Static IP"
    disableStaticIpOnTeam(input: DisableStaticIpOnTeamInput!): Team!
    "Set team default user level"
    setTeamDefaultUserLevel(input: SetTeamDefaultUserLevelInput!): Team!
    "Reset invite link"
    resetInviteLink(input: ResetInviteLinkInput!): Team!
    "Invite members to a team"
    inviteMembers(input: InviteMembersInput!): [TeamInvite!]!
    "Cancel a team invite"
    cancelInvite(teamInviteId: ID!): Team!
    "Add a verified email domain to a team"
    addTeamDomain(input: AddTeamDomainInput!): Team!
    "Remove a verified email domain from a team"
    removeTeamDomain(input: RemoveTeamDomainInput!): Team!
    "Set the team's avatar from an uploaded image, cropped to a square"
    setTeamAvatar(input: SetTeamAvatarInput!): Team!
    "Remove the avatar set on the team"
    removeTeamAvatar(input: RemoveTeamAvatarInput!): Team!
    "Extend trial period"
    extendTrial(teamAccountId: ID!): ExtendTrialResult!
    "Create or update team SAML settings"
    configureTeamSaml(input: ConfigureTeamSamlInput!): TeamSamlConfig!
    "Require members to sign in with a method to reach the team"
    setTeamEnforcedAuthMethod(input: SetTeamEnforcedAuthMethodInput!): Team!
    "Create or update team SAML settings"
    removeTeamSaml(teamAccountId: ID!): Team!
    "Import IdP metadata xml"
    importTeamSamlMetadata(
      input: ImportTeamSamlMetadataInput!
    ): ImportTeamSamlMetadataResult!
    "Turn the monthly report of a team on or off, for the authenticated user only"
    setMonthlyReportSubscription(
      input: SetMonthlyReportSubscriptionInput!
    ): TeamMember!
  }
`;

/**
 * Where a user lands on entering a team they just created or joined: the team,
 * or the welcome page first when they have not been through it yet.
 *
 * `offerAutoJoin` names the team in the welcome URL so the page offers to open
 * that one to the user's email domain, rather than guessing from their
 * memberships. Only a team's creator is asked.
 */
function getTeamEntryPath(input: {
  user: User;
  teamSlug: string;
  offerAutoJoin: boolean;
}): string {
  const teamPath = `/${input.teamSlug}`;
  if (input.user.signupSourceAskedAt) {
    return teamPath;
  }
  const searchParams = new URLSearchParams();
  if (input.offerAutoJoin) {
    searchParams.set("team", input.teamSlug);
  }
  searchParams.set("r", teamPath);
  return `/~/welcome?${searchParams}`;
}

/**
 * Add a Stripe product to a subscription if it's not already part of it.
 */
async function addStripeProductToSubscription(input: {
  stripeSubscriptionId: string;
  productId: string;
}) {
  const { stripeSubscriptionId, productId } = input;
  const [stripeSubscription, stripeProduct] = await Promise.all([
    stripe.subscriptions.retrieve(stripeSubscriptionId),
    stripe.products.retrieve(productId),
  ]);

  invariant(
    typeof stripeProduct.default_price === "string",
    "Product default_price is undefined",
  );

  const alreadyBought = stripeSubscription.items.data.some(
    (item) => item.price.product === stripeProduct.id,
  );

  // If the user has not already bought the product, we will add it to the subscription
  if (!alreadyBought) {
    await stripe.subscriptionItems.create({
      subscription: stripeSubscriptionId,
      price: stripeProduct.default_price,
    });
  }
}

/**
 * Remove a Stripe product from a subscription if it's part of it.
 */
async function removeStripeProductFromSubscription(input: {
  stripeSubscriptionId: string;
  productId: string;
}) {
  const { stripeSubscriptionId, productId } = input;
  const [stripeSubscription, stripeProduct] = await Promise.all([
    stripe.subscriptions.retrieve(stripeSubscriptionId),
    stripe.products.retrieve(productId),
  ]);

  const item = stripeSubscription.items.data.find(
    (item) => item.price.product === stripeProduct.id,
  );

  // If the user has bought the product, we will remove it from the subscription
  if (item) {
    await stripe.subscriptionItems.del(item.id);
  }
}

/**
 * Map the GraphQL member ordering enum onto the service's own, so the shared
 * query never has to know about generated GraphQL types.
 */
/**
 * A team is reachable from any of its public projects, so who belongs to it is
 * only listed to its own members.
 */
async function assertTeamMember(account: Account, auth: AuthViewer) {
  const permissions = await account.$getPermissions(auth);
  if (!permissions.includes("view")) {
    throw forbidden();
  }
}

function fromGraphQLTeamMembersOrderBy(
  orderBy: ITeamMembersOrderBy | null | undefined,
): TeamMembersOrder {
  switch (orderBy ?? ITeamMembersOrderBy.Date) {
    case ITeamMembersOrderBy.Date:
      return "date";
    case ITeamMembersOrderBy.NameAsc:
      return "name-asc";
    case ITeamMembersOrderBy.NameDesc:
      return "name-desc";
  }
}

/** What `TeamStaffMember` reads off the same membership row, resolved alike. */
export const teamMemberResolvers: Pick<ITeamMemberResolvers, "user" | "level"> =
  {
    user: async (teamUser, _args, ctx) => {
      const account = await ctx.loaders.AccountFromRelation.load({
        userId: teamUser.userId,
      });
      invariant(account, "account not found");
      return account;
    },
    level: (teamUser) => teamUser.userLevel as ITeamUserLevel,
  };

export const resolvers: IResolvers = {
  TeamGithubMember: {
    githubAccount: async (githubAccountMember, _args, ctx) => {
      const githubAccount = await ctx.loaders.GithubAccount.load(
        githubAccountMember.githubMemberId,
      );
      invariant(githubAccount, "GitHub account not found");
      return githubAccount;
    },
    teamMember: async (githubAccountMember, _args, ctx) => {
      return ctx.loaders.TeamUserFromGithubMember.load(githubAccountMember);
    },
  },
  TeamMember: {
    ...teamMemberResolvers,
    fromSSO: async (teamUser, _args, ctx) => {
      const [team, userAccount] = await Promise.all([
        ctx.loaders.Team.load(teamUser.teamId),
        ctx.loaders.AccountFromRelation.load({
          userId: teamUser.userId,
        }),
      ]);

      invariant(team, "team not found");
      invariant(userAccount, "user account not found");

      if (!team.ssoGithubAccountId || !userAccount.githubAccountId) {
        return false;
      }

      const githubTeamUser = await ctx.loaders.GitHubAccountMemberLoader.load({
        githubAccountId: team.ssoGithubAccountId,
        githubMemberId: userAccount.githubAccountId,
      });

      return Boolean(githubTeamUser);
    },
    receivesMonthlyReport: (teamUser) =>
      teamUser.monthlyReportOptedOutAt === null,
  },
  Team: {
    ...commonAccountResolvers,
    hasCustomAvatar: (account) => account.avatarKey !== null,
    avatarPending: (account) => checkIsDomainAvatarPending(account),
    me: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");

      if (!ctx.auth) {
        throw unauthenticated();
      }

      const teamUser = await TeamUser.query()
        .where("teamId", account.teamId)
        .where("userId", ctx.auth.user.id)
        .first();

      if (!teamUser) {
        invariant(
          ctx.auth.user.staff,
          "user is not staff and teamUser is undefined",
        );
        return null;
      }

      return teamUser;
    },
    enforcedAuthMethod: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId, "not a team account");
      const permissions = await ctx.loaders.AccountPermissions.load({
        account,
        auth: ctx.auth,
      });
      if (!permissions.includes("admin")) {
        return null;
      }
      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);
      return team.enforcedAuthMethod
        ? GRAPHQL_TEAM_AUTH_METHODS[team.enforcedAuthMethod]
        : null;
    },
    showEnterpriseOffer: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const permissions = await ctx.loaders.AccountPermissions.load({
        account,
        auth: ctx.auth,
      });
      if (!permissions.includes("billing")) {
        return false;
      }
      return getIsEnterpriseOfferShown(account);
    },
    viewerAuthMethod: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const { teamId } = account;
      invariant(teamId, "not a team account");
      const parsed = TeamAuthMethodSchema.safeParse(
        getAuthMethodForTeam(ctx.auth, teamId),
      );
      if (
        !parsed.success ||
        !(await checkAccountBelongsToTeam({
          teamId,
          userId: ctx.auth.user.id,
          authMethod: parsed.data,
        }))
      ) {
        return null;
      }
      return GRAPHQL_TEAM_AUTH_METHODS[parsed.data];
    },
    members: async (account, args, ctx) => {
      invariant(account.teamId, "not a team account");

      if (!ctx.auth) {
        throw unauthenticated();
      }

      await assertTeamMember(account, ctx.auth);

      const { first, after, levels, search } = args;

      const team = await ctx.loaders.Team.load(account.teamId);

      invariant(team, "team not found");

      // Shared with the REST API — same filters, same ordering.
      const result = await queryTeamMembers({
        team,
        filters: {
          search,
          levels,
          sso: args.sso,
          orderBy: fromGraphQLTeamMembersOrderBy(args.orderBy),
        },
      }).range(after, after + first - 1);

      return paginateResult({ result, first, after });
    },
    membersCount: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");
      return ctx.loaders.TeamMembersCountByTeamId.load(account.teamId);
    },
    ownersCount: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");
      return ctx.loaders.TeamOwnersCountByTeamId.load(account.teamId);
    },
    last30DaysScreenshots: async (account, _args, ctx) => {
      return ctx.loaders.AccountLast30DaysScreenshotsByAccountId.load(
        account.id,
      );
    },
    lastBuildDate: async (account, _args, ctx) => {
      return ctx.loaders.AccountLastBuildDateByAccountId.load(account.id);
    },
    githubMembers: async (account, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      await assertTeamMember(account, ctx.auth);

      const { first, after, search } = args;

      invariant(account.teamId);

      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);

      if (!team.ssoGithubAccountId) {
        return null;
      }

      const query = GithubAccountMember.query()
        .withGraphJoined("githubMember")
        .where(
          "github_account_members.githubAccountId",
          team.ssoGithubAccountId,
        )
        .orderBy("githubMember.login", "asc")
        .range(after, after + first - 1);

      if (search) {
        query.where("githubMember.login", "ilike", `%${search}%`);
      }

      if (typeof args.isTeamMember === "boolean") {
        if (args.isTeamMember) {
          query
            .withGraphJoined("githubMember.account")
            .whereIn(
              "githubMember:account.userId",
              TeamUser.query().select("userId").where("teamId", team.id),
            );
        } else {
          query
            .withGraphJoined("githubMember.account", {
              joinOperation: "leftJoin",
            })
            .where((qb) => {
              qb.whereNull("githubMember:account.userId").orWhereNotIn(
                "githubMember:account.userId",
                TeamUser.query().select("userId").where("teamId", team.id),
              );
            });
        }
      }

      const result = await query;

      return paginateResult({ result, first, after });
    },
    inviteLink: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      invariant(account.teamId);
      const [team, permissions] = await Promise.all([
        ctx.loaders.Team.load(account.teamId),
        Team.getPermissions(account.teamId, ctx.auth),
      ]);

      if (!permissions.includes("admin")) {
        return null;
      }

      invariant(team);
      const inviteLink = await team.$getInviteLink();
      return inviteLink;
    },
    teamDomains: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      invariant(account.teamId, "not a team account");
      const permissions = await Team.getPermissions(account.teamId, ctx.auth);
      if (!permissions.includes("admin")) {
        return [];
      }

      return TeamDomain.query()
        .where("teamId", account.teamId)
        .orderBy("domain", "asc");
    },
    ssoGithubAccount: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId);
      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);

      if (!team.ssoGithubAccountId) {
        return null;
      }

      return ctx.loaders.GithubAccount.load(team.ssoGithubAccountId);
    },
    samlSso: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId);
      const permissions = await Team.getPermissions(account.teamId, ctx.auth);
      if (!permissions.includes("admin")) {
        return null;
      }
      const samlConfig = await TeamSamlConfig.query().findOne({
        accountId: account.id,
      });
      return samlConfig ?? null;
    },
    samlPurchased: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId);
      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);
      return team.samlPurchased;
    },
    staticIpEnabled: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId);
      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);
      return team.staticIpEnabled;
    },
    staticIpAddresses: (_account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      return getStaticIpAddresses();
    },
    samlSpEntityId: (account) => {
      const values = getTeamSamlPublicValues(account.slug);
      return values.entityId;
    },
    samlAcsUrl: (account) => {
      const values = getTeamSamlPublicValues(account.slug);
      return values.acsUrl;
    },
    samlMetadataUrl: (account) => {
      const values = getTeamSamlPublicValues(account.slug);
      return values.metadataUrl;
    },
    samlSsoUrl: (account) => {
      const values = getTeamSamlPublicValues(account.slug);
      return values.ssoUrl;
    },
    defaultUserLevel: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      invariant(account.teamId);
      const team = await ctx.loaders.Team.load(account.teamId);
      invariant(team);

      return team.defaultUserLevel as ITeamDefaultUserLevel;
    },
    githubLightInstallation: async (account, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      if (!account.githubLightInstallationId) {
        return null;
      }

      const installation = await ctx.loaders.GithubInstallation.load(
        account.githubLightInstallationId,
      );
      invariant(installation);
      if (installation.deleted) {
        return null;
      }
      return installation;
    },
    invites: async (account, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      invariant(account.teamId);
      const permissions = await Team.getPermissions(account.teamId, ctx.auth);

      if (!permissions.includes("admin")) {
        return null;
      }

      const { first, after, search } = args;

      // Shared with the REST API.
      const result = await queryTeamInvites({
        teamId: account.teamId,
        search,
      }).range(after, after + first - 1);

      return paginateResult({ result, first, after });
    },
  },
  TeamInvite: {
    id: (teamInvite) => TeamInvite.formatId(teamInvite),
    team: async (teamInvite, _args, ctx) => {
      const teamAccount = await ctx.loaders.AccountFromRelation.load({
        teamId: teamInvite.teamId,
      });
      invariant(teamAccount, "team account not found");
      return teamAccount;
    },
    invitedBy: async (teamInvite, _args, ctx) => {
      const invitedByAccount = await ctx.loaders.AccountFromRelation.load({
        userId: teamInvite.invitedById,
      });
      invariant(invitedByAccount, "invited by account not found");
      return invitedByAccount;
    },
    avatar: (teamInvite) => {
      const firstEmailLetter = teamInvite.email.charAt(0);
      invariant(firstEmailLetter);
      return {
        url: () => null,
        initial: firstEmailLetter.toUpperCase(),
        color: getAvatarColor(teamInvite.email),
      };
    },
    expired: (teamInvite) => {
      return new Date(teamInvite.expiresAt) < new Date();
    },
  },
  TeamDomain: {
    team: async (teamDomain, _args, ctx) => {
      const teamAccount = await ctx.loaders.AccountFromRelation.load({
        teamId: teamDomain.teamId,
      });
      invariant(teamAccount, "team account not found");
      return teamAccount;
    },
  },
  AutoInvite: {
    team: async (autoInvite: AutoInvite, _args, ctx) => {
      const teamAccount = await ctx.loaders.AccountFromRelation.load({
        teamId: autoInvite.teamId,
      });
      invariant(teamAccount, "team account not found");
      return teamAccount;
    },
  },
  Query: {
    autoInvites: async (_root, _args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      return getAutoInvitesForUser({ userId: ctx.auth.user.id });
    },
    teamInvite: async (_root, args) => {
      const team = await Team.query()
        .withGraphFetched("account")
        .findOne({ inviteSecret: encryptDeterministic(args.secret) });

      if (team) {
        return team.account;
      }

      return null;
    },
    invite: async (_root, args) => {
      const teamInvite = await TeamInvite.query()
        .where("secret", encryptDeterministic(args.secret))
        .whereRaw(`"expiresAt" > now()`)
        .first();

      return teamInvite ?? null;
    },
  },
  Mutation: {
    createTeam: async (_root, args, ctx) => {
      const { auth } = ctx;

      if (!auth) {
        throw unauthenticated();
      }

      let teamAccount;
      try {
        teamAccount = await createTeamAccount({
          name: parseTeamName(args.input.name),
          ownerId: auth.user.id,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }

      await teamAvatarJob.push(teamAccount.id);

      if (args.input.autoJoinDomain) {
        invariant(teamAccount.teamId, "team account has no teamId");
        const domain = await enableTeamDomainAutoJoin({
          auth,
          teamId: teamAccount.teamId,
          expectedDomain: args.input.autoJoinDomain,
        });
        if (!domain) {
          throw badUserInput(
            `@${args.input.autoJoinDomain} is not one of your verified company domains.`,
            { field: "autoJoinDomain" },
          );
        }
      }

      const [hasSubscribedToTrial, plan] = await Promise.all([
        auth.account.$checkHasSubscribedToTrial(),
        getStripeProPlanOrThrow(),
      ]);

      const teamUrl = new URL(`/${teamAccount.slug}`, config.get("server.url"))
        .href;
      const doneUrl = new URL(
        getTeamEntryPath({
          user: auth.user,
          teamSlug: teamAccount.slug,
          offerAutoJoin: true,
        }),
        config.get("server.url"),
      ).href;

      const redirectToStripe = async ({ trial }: { trial: boolean }) => {
        const session = await createStripeCheckoutSession({
          teamAccount,
          plan,
          subscriberAccount: auth.account,
          trial,
          successUrl: doneUrl,
          cancelUrl: `${teamUrl}?checkout=cancel`,
        });

        invariant(session.url, "session.url missing");

        return { team: teamAccount, redirectUrl: session.url };
      };

      // If the user has already subscribed to a trial, we will redirect to the checkout page
      if (hasSubscribedToTrial) {
        return redirectToStripe({ trial: false });
      }

      // Else we will try to setup trial server-side

      // Try to get or create a Stripe customer for the user
      const stripeCustomerId = await getCustomerIdFromUserAccount(auth.account);

      // If we failed to create a customer (no email), we will redirect to checkout page
      if (!stripeCustomerId) {
        return redirectToStripe({ trial: true });
      }

      // Register the Stripe customer id to the team account
      await teamAccount.$query().patchAndFetch({ stripeCustomerId });

      await createStripeTrialSubscription({
        teamAccount,
        subscriberId: auth.user.id,
        stripeCustomerId,
        days: TRIAL_DAYS,
      });

      return {
        team: teamAccount,
        redirectUrl: doneUrl,
      };
    },
    extendTrial: async (_root, args, ctx) => {
      const { auth } = ctx;

      if (!auth) {
        throw unauthenticated();
      }

      const [teamAccount, plan] = await Promise.all([
        getAccountWithPermission({
          id: args.teamAccountId,
          auth,
          permission: "billing",
        }),
        getStripeProPlanOrThrow(),
      ]);

      const manager = teamAccount.$getSubscriptionManager();
      const canExtendTrial = await manager.checkCanExtendTrial();

      if (!canExtendTrial) {
        throw badUserInput("This team can only extend the trial period once.");
      }

      const teamUrl = new URL(`/${teamAccount.slug}`, config.get("server.url"))
        .href;

      const stripeCustomerId = await getCustomerIdFromUserAccount(auth.account);

      // If we failed to create a customer (no email), we will redirect to checkout page
      if (!stripeCustomerId) {
        const session = await createStripeCheckoutSession({
          teamAccount,
          plan,
          subscriberAccount: auth.account,
          trial: true,
          successUrl: teamUrl,
          cancelUrl: `${teamUrl}?checkout=cancel`,
        });

        invariant(session.url, "session.url missing");

        return { team: teamAccount, redirectUrl: session.url };
      }

      await createStripeTrialSubscription({
        teamAccount,
        subscriberId: auth.user.id,
        stripeCustomerId,
        days: TRIAL_DAYS,
      });

      await notifyDiscord({
        content:
          `Trial extended for ${formatDiscordLink(teamAccount.displayName, teamUrl)} (by ${auth.user.email ?? "unknown email"})`.trim(),
      }).catch((error) => {
        captureException(error);
      });

      return {
        team: teamAccount,
        redirectUrl: teamUrl,
      };
    },
    leaveTeam: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const account = await Account.query()
        .findById(args.input.teamAccountId)
        .throwIfNotFound();
      invariant(account.teamId, "not a team account");

      // Through the shared removal, which promotes whoever is left alone: a
      // caller who is not a member removes nobody, so they must not get that far.
      const teamUser = await TeamUser.query()
        .select("id")
        .findOne({ teamId: account.teamId, userId: ctx.auth.user.id });
      if (!teamUser) {
        throw forbidden("You are not a member of this team");
      }

      try {
        await deleteTeamMembership({
          teamId: account.teamId,
          teamUserId: teamUser.id,
          actor: ctx.auth,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }

      return true;
    },
    removeUserFromTeam: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        return await removeTeamMember({
          account,
          auth: ctx.auth,
          userAccountId: args.input.userAccountId,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    acceptTeamInvite: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const team = await Team.query()
        .withGraphFetched("account")
        .findOne({ inviteSecret: encryptDeterministic(args.secret) });

      invariant(team, "Invalid invite secret");

      const teamUser = await TeamUser.query().findOne({
        teamId: team.id,
        userId: auth.user.id,
      });

      if (teamUser) {
        return team.account;
      }

      await transaction(async (trx) => {
        await Promise.all([
          // Add the user to the team.
          TeamUser.query(trx).insert({
            userId: auth.user.id,
            teamId: team.id,
            userLevel: team.defaultUserLevel,
          }),
          // Delete all invites for this user email.
          TeamInvite.query(trx)
            .where("teamId", team.id)
            .whereIn(
              "email",
              UserEmail.query()
                .select("email")
                .where("userId", auth.user.id)
                .where("verified", true),
            ),
        ]);
        await recordMembersJoined({
          trx,
          actor: auth,
          memberships: [
            {
              teamId: team.id,
              userId: auth.user.id,
              level: team.defaultUserLevel,
            },
          ],
          method: "invite_link",
        });
      });

      return team.account;
    },
    acceptInvite: async (_root, args, ctx) => {
      const teamInvite = await TeamInvite.query()
        .where("secret", encryptDeterministic(args.secret))
        .whereRaw(`"expiresAt" > now()`)
        .withGraphFetched("team.account")
        .first();

      if (!teamInvite) {
        throw notFound("Invitation not found or expired");
      }

      const { team } = teamInvite;
      const teamAccount = team.account;
      const email = sanitizeEmail(teamInvite.email);

      const { auth } = ctx;

      if (!auth) {
        const { user } = await getOrCreateUserByVerifiedEmail(email);

        // Add user to the team and delete the invite in a transaction.
        await transaction(async (trx) => {
          const [inserted] = await Promise.all([
            // Add the user to the team.
            TeamUser.query(trx)
              .insert({
                userId: user.id,
                teamId: team.id,
                userLevel: teamInvite.userLevel,
              })
              .onConflict()
              .ignore()
              .returning("id"),
            // Delete the invite.
            teamInvite.$query(trx).delete(),
          ]);
          // An ignored conflict hands back the input, without an id.
          if (inserted.id) {
            await recordMembersJoined({
              trx,
              actor: { type: "session", user },
              memberships: [
                {
                  teamId: team.id,
                  userId: user.id,
                  level: teamInvite.userLevel,
                },
              ],
              method: "invite",
            });
          }
        });

        invariant(ctx.req && ctx.res, "Login is only available over HTTP");
        // The invite link was mailed to this address, so holding it proves the
        // email the same way a login code does.
        await startSession(ctx.req, ctx.res, {
          userId: user.id,
          method: "email",
        });
        return { team: teamAccount };
      }

      await transaction(async (trx) => {
        const [inserted] = await Promise.all([
          TeamUser.query(trx)
            .insert({
              userId: auth.user.id,
              teamId: team.id,
              userLevel: teamInvite.userLevel,
            })
            .onConflict()
            .ignore()
            .returning("id"),
          teamInvite.$query(trx).delete(),
        ]);
        if (inserted.id) {
          await recordMembersJoined({
            trx,
            actor: auth,
            memberships: [
              {
                teamId: team.id,
                userId: auth.user.id,
                level: teamInvite.userLevel,
              },
            ],
            method: "invite",
          });
        }
      });

      return { team: teamAccount };
    },
    joinTeam: async (_root, args, ctx) => {
      const { auth } = ctx;

      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await Account.query()
        .findById(args.teamAccountId)
        .throwIfNotFound();

      const { teamId } = teamAccount;
      invariant(teamId, "Account is not a team");

      const [team, teamInvite, hasAutoInvite] = await Promise.all([
        Team.query()
          .select("id", "defaultUserLevel")
          .findById(teamId)
          .throwIfNotFound(),
        TeamInvite.query()
          .whereRaw(`"expiresAt" > now()`)
          .where("teamId", teamId)
          .whereIn(
            "email",
            UserEmail.query()
              .select("email")
              .where("userId", auth.user.id)
              .where("verified", true),
          )
          .first(),
        hasAutoInviteForTeam({
          userId: auth.user.id,
          teamId,
        }),
      ]);

      if (!teamInvite && !hasAutoInvite) {
        throw badUserInput("You don't have an invite for this team");
      }

      const userLevel = teamInvite?.userLevel ?? team.defaultUserLevel;

      await transaction(async (trx) => {
        const [inserted] = await Promise.all([
          // Add the user to the team.
          TeamUser.query(trx)
            .insert({
              userId: auth.user.id,
              teamId,
              userLevel,
            })
            .onConflict()
            .ignore()
            .returning("id"),
          // Delete the invite.
          teamInvite ? teamInvite.$query(trx).delete() : null,
        ]);
        if (inserted.id) {
          await recordMembersJoined({
            trx,
            actor: auth,
            memberships: [{ teamId, userId: auth.user.id, level: userLevel }],
            method: teamInvite ? "invite" : "email_domain",
          });
        }
      });

      return {
        team: teamAccount,
        redirectPath: getTeamEntryPath({
          user: auth.user,
          teamSlug: teamAccount.slug,
          offerAutoJoin: false,
        }),
      };
    },
    setTeamMemberLevel: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        return await setTeamMemberLevel({
          account,
          auth: ctx.auth,
          userAccountId: args.input.userAccountId,
          level: args.input.level,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    deleteTeam: async (_root, args, ctx) => {
      await deleteAccount({ id: args.input.accountId, auth: ctx.auth });
      return true;
    },
    enableGitHubSSOOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const [installation, hasAccessToInstallation, teamAccount] =
        await Promise.all([
          GithubInstallation.query()
            .findOne("githubId", args.input.ghInstallationId)
            .where("deleted", false)
            .throwIfNotFound(),
          checkUserHasAccessToInstallation(
            auth.account,
            args.input.ghInstallationId,
          ),
          getAdminAccount({
            id: args.input.teamAccountId,
            auth,
          }).then((account) => account.$fetchGraph("githubLightInstallation")),
        ]);

      if (!hasAccessToInstallation) {
        throw forbidden("User does not have access to GitHub installation");
      }

      const app =
        teamAccount.githubLightInstallation &&
        !teamAccount.githubLightInstallation.deleted
          ? "light"
          : "main";

      const appOctokit = getAppOctokit({
        app,
        proxy: await checkInstallationUsesProxy(installation),
      });

      const ghInstallation = await appOctokit.apps.getInstallation({
        installation_id: installation.githubId,
      });
      const ghOrg = ghInstallation.data.account;
      invariant(ghOrg, "GitHub Organization not found");
      invariant("type" in ghOrg, "GitHub enterprise not supported");

      const githubAccount = await getOrCreateGithubAccount(ghOrg);

      const octokit = await getInstallationOctokit(installation, appOctokit);
      invariant(octokit, "Invalid installation");

      const { teamId } = teamAccount;
      invariant(teamId, "Account teamId is undefined");

      const newTeamUserInputs = await importOrgMembers({
        octokit,
        org: ghOrg.login,
        teamId,
        githubAccount,
      });

      const manager = teamAccount.$getSubscriptionManager();
      const [plan, subscriptionStatus, subscription] = await Promise.all([
        manager.getPlan(),
        manager.getSubscriptionStatus(),
        manager.getActiveSubscription(),
      ]);

      if (!checkIsActiveSubscriptionStatus(subscriptionStatus)) {
        throw forbidden("A valid subscription is required to enable SSO");
      }

      const priced = !plan?.githubSsoIncluded;

      if (priced) {
        if (!checkCanBillAddOns(subscription)) {
          throw forbidden(
            "Your plan does not allow enabling GitHub SSO, please contact us.",
          );
        }

        if (checkIsYearlyPlan(plan)) {
          throw forbidden(
            "GitHub SSO cannot be added to a yearly plan, please contact us.",
          );
        }

        await addStripeProductToSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.githubSSOProductId"),
        });
      }

      // Enable SSO and add members in a transaction
      await transaction(async (trx) => {
        await Promise.all([
          Team.query(trx).findById(teamId).patch({
            ssoGithubAccountId: githubAccount.id,
          }),
          newTeamUserInputs.length > 0
            ? TeamUser.query(trx).insert(newTeamUserInputs)
            : null,
        ]);
        await recordMembersJoined({
          trx,
          actor: auth,
          memberships: newTeamUserInputs.map((input) => ({
            teamId: input.teamId,
            userId: input.userId,
            level: input.userLevel,
          })),
          method: "sso",
        });
        await recordAuditTrail({
          trx,
          actor: auth,
          action: "github_sso.enabled",
          accountId: teamAccount.id,
          data: { organization: ghOrg.login },
        });
      });

      return teamAccount;
    },
    disableGitHubSSOOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      invariant(teamAccount.teamId, "Account teamId is undefined");

      const manager = teamAccount.$getSubscriptionManager();
      const subscription = await manager.getActiveSubscription();

      if (subscription?.stripeSubscriptionId) {
        await removeStripeProductFromSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.githubSSOProductId"),
        });
      }

      const { teamId } = teamAccount;
      await updateTeam({
        teamId,
        accountId: teamAccount.id,
        actor: auth,
        patch: { ssoGithubAccountId: null },
        action: "github_sso.disabled",
      });

      return teamAccount;
    },
    enableSAMLSSOOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      const { teamId } = teamAccount;
      invariant(teamId, "Account teamId is undefined");

      const manager = teamAccount.$getSubscriptionManager();
      const [plan, subscriptionStatus, subscription] = await Promise.all([
        manager.getPlan(),
        manager.getSubscriptionStatus(),
        manager.getActiveSubscription(),
      ]);

      if (!checkIsActiveSubscriptionStatus(subscriptionStatus)) {
        throw forbidden("A valid subscription is required to enable SAML SSO");
      }

      const priced = !plan?.samlIncluded;

      if (priced) {
        if (!checkCanBillAddOns(subscription)) {
          throw forbidden(
            "Your plan does not allow enabling SAML SSO, please contact us.",
          );
        }

        if (checkIsYearlyPlan(plan)) {
          throw forbidden(
            "SAML SSO cannot be added to a yearly plan, please contact us.",
          );
        }

        await addStripeProductToSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.samlSSOProductId"),
        });
      }
      await updateTeam({
        teamId,
        accountId: teamAccount.id,
        actor: auth,
        patch: { samlPurchased: true },
        action: "saml_addon.enabled",
      });

      return teamAccount;
    },
    disableSAMLSSOOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      invariant(teamAccount.teamId, "Account teamId is undefined");

      const manager = teamAccount.$getSubscriptionManager();
      const [plan, subscription] = await Promise.all([
        manager.getPlan(),
        manager.getActiveSubscription(),
      ]);

      if (subscription?.stripeSubscriptionId) {
        await removeStripeProductFromSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.samlSSOProductId"),
        });
      }

      const { teamId } = teamAccount;
      await transaction(async (trx) => {
        await updateTeam({
          trx,
          teamId,
          accountId: teamAccount.id,
          actor: auth,
          patch: { samlPurchased: false },
          action: "saml_addon.disabled",
        });
        if (!plan?.samlIncluded) {
          await clearEnforcedSaml({
            trx,
            teamId,
            accountId: teamAccount.id,
            actor: auth,
          });
        }
      });

      return teamAccount;
    },
    enableStaticIpOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      const { teamId } = teamAccount;
      invariant(teamId, "Account teamId is undefined");

      const manager = teamAccount.$getSubscriptionManager();
      const [plan, subscriptionStatus, subscription] = await Promise.all([
        manager.getPlan(),
        manager.getSubscriptionStatus(),
        manager.getActiveSubscription(),
      ]);

      if (!checkIsActiveSubscriptionStatus(subscriptionStatus)) {
        throw forbidden("A valid subscription is required to enable Static IP");
      }

      if (!plan?.staticIpIncluded) {
        if (!checkCanBillAddOns(subscription)) {
          throw forbidden(
            "Your plan does not allow enabling Static IP, please contact us.",
          );
        }

        if (checkIsYearlyPlan(plan)) {
          throw forbidden(
            "Static IP cannot be added to a yearly plan, please contact us.",
          );
        }

        await addStripeProductToSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.staticIpProductId"),
        });
      }
      await updateTeam({
        teamId,
        accountId: teamAccount.id,
        actor: auth,
        patch: { staticIpEnabled: true },
        action: "static_ip.enabled",
      });

      return teamAccount;
    },
    disableStaticIpOnTeam: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      const { teamId } = teamAccount;
      invariant(teamId, "Account teamId is undefined");

      const subscription = await teamAccount
        .$getSubscriptionManager()
        .getActiveSubscription();

      if (subscription?.stripeSubscriptionId) {
        await removeStripeProductFromSubscription({
          stripeSubscriptionId: subscription.stripeSubscriptionId,
          productId: config.get("stripe.staticIpProductId"),
        });
      }
      await updateTeam({
        teamId,
        accountId: teamAccount.id,
        actor: auth,
        patch: { staticIpEnabled: false },
        action: "static_ip.disabled",
      });

      return teamAccount;
    },
    setTeamDefaultUserLevel: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        return await setTeamDefaultUserLevel({
          account,
          auth: ctx.auth,
          level: args.input.level,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    resetInviteLink: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        await resetTeamInviteLink({ account, auth: ctx.auth });
        return account;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    inviteMembers: async (_root, args, ctx) => {
      const { auth } = ctx;

      if (!auth) {
        throw unauthenticated();
      }

      try {
        const account = await loadAccountById(args.input.teamAccountId);
        return await inviteTeamMembers({
          account,
          auth,
          actorAccount: auth.account,
          members: args.input.members,
          requestLocation: ctx.requestLocation,
        });
      } catch (error) {
        // The dashboard highlights the offending rows of its input array, so
        // map the rejected addresses back to their positions in it.
        if (error instanceof AlreadyTeamMembersError) {
          throw badUserInput("User already in the team", {
            field: error.emails.map((email) => {
              const index = args.input.members.findIndex(
                (member) => sanitizeEmail(member.email) === email,
              );
              return `members.${index}.email`;
            }),
          });
        }
        throw toGraphQLError(error);
      }
    },
    addTeamDomain: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        // Shared with the REST API — same public-provider and verified-address
        // rules.
        await addTeamDomain({
          account,
          auth: ctx.auth,
          domain: args.input.domain,
        });
        return account;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    removeTeamDomain: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const teamDomain = await TeamDomain.query().findById(
        args.input.teamDomainId,
      );
      if (!teamDomain) {
        throw notFound("Team domain not found");
      }

      const teamAccount = await ctx.loaders.AccountFromRelation.load({
        teamId: teamDomain.teamId,
      });
      if (!teamAccount) {
        throw notFound("Team domain not found");
      }

      try {
        await removeTeamDomain({
          account: teamAccount,
          auth: ctx.auth,
          domain: teamDomain.domain,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }

      return teamAccount;
    },
    setTeamAvatar: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth: ctx.auth,
      });
      invariant(teamAccount.teamId, "Account teamId is undefined");
      try {
        return await setAccountAvatarFromUpload({
          account: teamAccount,
          userId: ctx.auth.user.id,
          uploadKey: args.input.uploadKey,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    removeTeamAvatar: async (_root, args, ctx) => {
      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth: ctx.auth,
      });
      invariant(teamAccount.teamId, "Account teamId is undefined");
      return removeAccountAvatar(teamAccount);
    },
    configureTeamSaml: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      });

      if (!(await checkHasAccessToSAML(teamAccount))) {
        throw forbidden(
          "SAML SSO is not included in your plan. Enable the SAML SSO add-on to use it.",
        );
      }

      const existing = await TeamSamlConfig.query().findOne({
        accountId: teamAccount.id,
      });

      const signingCertificate = args.input.signingCertificate;
      const hasSigningCertificateInput = signingCertificate != null;

      const patchData = omitUndefinedValues({
        idpEntityId: args.input.idpEntityId ?? undefined,
        ssoUrl: args.input.ssoUrl ?? undefined,
        signingCertificate: args.input.signingCertificate ?? undefined,
        expirationCheckAt: hasSigningCertificateInput
          ? new Date().toISOString()
          : undefined,
        enabled: args.input.enabled ?? undefined,
      });

      if (signingCertificate != null) {
        try {
          parseSamlSigningCertificate(signingCertificate);
        } catch (error) {
          if (error instanceof Error) {
            throw badUserInput(error.message, {
              field: "signingCertificate",
            });
          }
          throw badUserInput("Invalid signing certificate.", {
            field: "signingCertificate",
          });
        }
      }

      const changes = getAuditChanges(existing ?? {}, patchData, {
        secrets: ["signingCertificate"],
      });
      // Turning SAML on or off is what members notice, so it is an action of
      // its own rather than one more setting.
      const toggled = changes.find((change) => change.field === "enabled");
      const settings = changes.filter(
        (change) =>
          change.field !== "enabled" && change.field !== "expirationCheckAt",
      );
      const accountId = teamAccount.id;
      return transaction(async (trx) => {
        const config = existing
          ? await existing.$query(trx).patchAndFetch(patchData)
          : await TeamSamlConfig.query(trx).insertAndFetch({
              accountId,
              ...patchData,
            });
        await recordAuditTrails({
          trx,
          actor: auth,
          entries: [
            ...(settings.length > 0
              ? [
                  {
                    action: "saml.configured" as const,
                    accountId,
                    data: { changes: settings },
                  },
                ]
              : []),
            ...(toggled
              ? [
                  {
                    action: toggled.to
                      ? ("saml.enabled" as const)
                      : ("saml.disabled" as const),
                    accountId,
                  },
                ]
              : []),
          ],
        });
        return config;
      });
    },
    removeTeamSaml: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.teamAccountId,
        auth,
      });

      const { teamId } = teamAccount;
      invariant(teamId, "not a team account");
      await transaction(async (trx) => {
        const deleted = await TeamSamlConfig.query(trx)
          .where({ accountId: teamAccount.id })
          .delete();
        await clearEnforcedSaml({
          trx,
          teamId,
          accountId: teamAccount.id,
          actor: auth,
        });
        if (deleted > 0) {
          await recordAuditTrail({
            trx,
            actor: auth,
            action: "saml.removed",
            accountId: teamAccount.id,
          });
        }
      });

      return teamAccount.$query();
    },
    setTeamEnforcedAuthMethod: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth,
      }).then((account) => account.$fetchGraph("team"));
      const { team } = teamAccount;
      invariant(team, "not a team account");
      const { authMethod } = args.input;

      if (authMethod) {
        const messages = AUTH_METHOD_REFUSAL_MESSAGES[authMethod];
        if (!(await checkTeamAuthMethodAvailable(team, authMethod))) {
          throw forbidden(messages.missingSetUp);
        }
        // Requiring a sign-in the admin does not meet would lock them out of
        // the team on their next request.
        if (getAuthMethodForTeam(auth, team.id) !== authMethod) {
          throw forbidden(messages.notSignedIn);
        }
        if (
          !(await checkAccountBelongsToTeam({
            teamId: team.id,
            userId: auth.user.id,
            authMethod,
          }))
        ) {
          throw forbidden(messages.foreignAccount ?? messages.notSignedIn);
        }
      }

      const from = team.enforcedAuthMethod;
      const to = authMethod ?? null;
      if (from !== to) {
        await transaction(async (trx) => {
          await Team.query(trx)
            .findById(team.id)
            .patch({ enforcedAuthMethod: to });
          await recordAuditTrail({
            trx,
            actor: auth,
            action: "auth_method.enforced",
            accountId: teamAccount.id,
            data: { from, to },
          });
        });
      }
      ctx.loaders.Team.clear(team.id);

      return teamAccount;
    },
    importTeamSamlMetadata: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const teamAccount = await getAdminAccount({
        id: args.input.teamAccountId,
        auth: ctx.auth,
      });

      if (!(await checkHasAccessToSAML(teamAccount))) {
        throw forbidden(
          "SAML SSO is not included in your plan. Enable the SAML SSO add-on to use it.",
        );
      }

      return parseIdpMetadataXml(args.input.metadataXml);
    },
    setMonthlyReportSubscription: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      try {
        const account = await loadAccountById(args.input.teamAccountId);
        const teamUser = await setMonthlyReportSubscription({
          account,
          userId: ctx.auth.user.id,
          subscribed: args.input.subscribed,
        });
        if (!teamUser) {
          throw forbidden("You are not a member of this team.");
        }
        return teamUser;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    cancelInvite: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }

      const parsedId = TeamInvite.parseId(args.teamInviteId);
      if (!parsedId) {
        throw notFound("Team invite not found");
      }

      const teamAccount = await ctx.loaders.AccountFromRelation.load({
        teamId: parsedId.teamId,
      });
      if (!teamAccount) {
        throw notFound("Team invite not found");
      }

      try {
        await cancelTeamInvite({
          account: teamAccount,
          auth: ctx.auth,
          inviteId: args.teamInviteId,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }

      return teamAccount;
    },
  },
};

/**
 * Stop requiring SAML from the team's members, when it does: once SAML is gone
 * they could not satisfy it.
 */
/** Patch a team and record the change, in one transaction. */
async function updateTeam(args: {
  teamId: string;
  accountId: string;
  actor: AuditActor;
  patch: Partial<
    Pick<Team, "ssoGithubAccountId" | "samlPurchased" | "staticIpEnabled">
  >;
  action:
    | "github_sso.disabled"
    | "saml_addon.enabled"
    | "saml_addon.disabled"
    | "static_ip.enabled"
    | "static_ip.disabled";
  trx?: TransactionOrKnex;
}) {
  const { teamId, accountId, actor, patch, action } = args;
  await transaction(args.trx, async (trx) => {
    await Team.query(trx).findById(teamId).patch(patch);
    await recordAuditTrail({ trx, actor, action, accountId });
  });
}

/** Stop requiring SAML from members, once the team can no longer use it. */
async function clearEnforcedSaml(args: {
  teamId: string;
  accountId: string;
  actor: AuditActor;
  trx: TransactionOrKnex;
}) {
  const { teamId, accountId, actor, trx } = args;
  const cleared = await Team.query(trx)
    .findById(teamId)
    .where("enforcedAuthMethod", "saml")
    .patch({ enforcedAuthMethod: null });
  if (cleared > 0) {
    await recordAuditTrail({
      trx,
      actor,
      action: "auth_method.enforced",
      accountId,
      data: { from: "saml", to: null },
    });
  }
}

const GRAPHQL_TEAM_AUTH_METHODS: Record<TeamAuthMethod, ITeamAuthMethod> = {
  google: ITeamAuthMethod.Google,
  github: ITeamAuthMethod.Github,
  saml: ITeamAuthMethod.Saml,
};

/** Why `setTeamEnforcedAuthMethod` refuses a method. */
const AUTH_METHOD_REFUSAL_MESSAGES: Record<
  TeamAuthMethod,
  { missingSetUp: string; notSignedIn: string; foreignAccount?: string }
> = {
  google: {
    missingSetUp: "This team has no domain. Add one before requiring Google.",
    notSignedIn:
      "You are not signed in with Google. Sign in with Google, then try again.",
    foreignAccount:
      "Your Google account is not a Google Workspace account on one of the team's domains. Sign in with one, then try again.",
  },
  github: {
    missingSetUp:
      "This team has no GitHub organization linked. Set up GitHub SSO before requiring GitHub.",
    notSignedIn:
      "You are not signed in with GitHub. Sign in with GitHub, then try again.",
    foreignAccount:
      "Your GitHub account is not in the team's GitHub organization. Sign in with a GitHub account that is, then try again.",
  },
  saml: {
    missingSetUp:
      "SAML SSO is off for this team. Enable it before requiring it.",
    notSignedIn:
      "You are not signed in with SAML SSO. Sign in with SAML SSO, then try again.",
    // None: a SAML login belongs to the team whose IdP answered.
  },
};
