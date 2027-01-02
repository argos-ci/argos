import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { GitbeakerRequestError } from "@gitbeaker/rest";
import gqlTag from "graphql-tag";

import { publishAccountChanged, watchAccount } from "@/account/account-events";
import { getAccountAvatar } from "@/account/avatar";
import {
  recordAuditTrail,
  recordAuditTrails,
  type AuditEntry,
} from "@/audit-log/record";
import { disconnectGitHubAuth } from "@/auth/github";
import { disconnectGitLabAuth } from "@/auth/gitlab";
import { disconnectGoogleAuth } from "@/auth/google";
import { signInstallState } from "@/auth/install-state";
import { completeLogin } from "@/auth/login";
import config from "@/config";
import { Account, StripeInvoice } from "@/database/models";
import {
  authenticateWithEmail,
  checkAccountSlug,
  parseAccountName,
  parseTeamName,
  requestEmailSignin,
  requestEmailSignup,
} from "@/database/services/account";
import {
  getRestrictedVisibleProjectIds,
  getProjectVisibility,
  queryAccountProjects,
} from "@/database/services/project";
import { updateSpendManagement } from "@/database/services/spend-management";
import { queryActiveTests } from "@/database/services/test";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { getGitlabClient, getGitlabClientFromAccount } from "@/gitlab";
import { getAccountMetrics } from "@/metrics/account";
import {
  checkOriginEnabled,
  getOriginInstallUrl,
  originInstallationSyncJob,
} from "@/origin";
import { boltApp } from "@/slack/app";
import { uninstallSlackInstallation } from "@/slack/helpers";
import { encodeStripeClientReferenceId } from "@/stripe";
import { getUnpaidInvoice } from "@/stripe/unpaid-invoice";
import { getUpcomingInvoice } from "@/stripe/upcoming-invoice";
import {
  getCappedTestMinutes,
  getTestBalancingLimit,
} from "@/test-report/limit";
import { getSuiteTestMinutes } from "@/test-report/suite-minutes";
import { HTTPError } from "@/util/error";

import {
  IAccountPermission,
  IAccountSubscriptionStatus,
  IResolvers,
  ISubscriptionAccountChangedArgs,
  IUpdateAccountInput,
} from "../__generated__/resolver-types";
import type { Context } from "../context";
import {
  assertAccountPermission,
  assertTeamAuthMethodSatisfied,
  getAccountWithPermission,
  getAdminAccount,
} from "../services/account";
import { getVisibleProjectIds } from "../services/project";
import { primeActiveTestMetrics } from "../services/test";
import {
  assertAuth,
  badUserInput,
  forbidden,
  notFound,
  toGraphQLError,
  unauthenticated,
} from "../util";
import { paginateResult } from "./PageInfo";

const { gql } = gqlTag;
export const typeDefs = gql`
  type AccountAvatar {
    url(size: Int!): String
    initial: String!
    color: String!
  }

  enum AccountSubscriptionStatus {
    "Ongoing paid subscription"
    active
    "Ongoing trial, no payment method on file yet"
    trialing
    """
    Ongoing trial with a payment method on file. Team features are unlocked
    """
    trialing_with_payment_method
    "Payment due"
    past_due
    "Post-cancelation date"
    canceled
    "Incomplete"
    incomplete
    "Incomplete expired"
    incomplete_expired
    "Unpaid"
    unpaid
    "Paused"
    paused
    "Trial expired"
    trial_expired
  }

  enum AccountPermission {
    admin
    "Manage the plan, spend limit and invoices"
    billing
    view
  }

  type AccountScreenshotMetricDataPoint {
    ts: Timestamp!
    total: Int!
    projects: JSONObject!
    "Screenshots captured from Storybook stories, already counted in the total"
    storybook: Int!
  }

  type AccountScreenshotMetricData {
    total: Int!
    projects: JSONObject!
    "Screenshots captured from Storybook stories, already counted in the total"
    storybook: Int!
  }

  type AccountBuildsMetricDataPoint {
    ts: Timestamp!
    total: Int!
    projects: JSONObject!
    "Builds concluded with changes detected"
    changesDetected: Int!
    "Builds concluded with no changes"
    noChanges: Int!
    "Builds with changes detected, accepted by a reviewer"
    accepted: Int!
    "Builds with changes detected, rejected by a reviewer"
    rejected: Int!
  }

  type AccountBuildsMetricData {
    total: Int!
    projects: JSONObject!
    "Builds concluded with changes detected"
    changesDetected: Int!
    "Builds concluded with no changes"
    noChanges: Int!
    "Builds with changes detected, accepted by a reviewer"
    accepted: Int!
    "Builds with changes detected, rejected by a reviewer"
    rejected: Int!
  }

  type AccountScreenshotMetrics {
    series: [AccountScreenshotMetricDataPoint!]!
    all: AccountScreenshotMetricData!
    projects: [Project!]!
  }

  type AccountBuildsMetrics {
    series: [AccountBuildsMetricDataPoint!]!
    all: AccountBuildsMetricData!
    projects: [Project!]!
  }

  type AccountMetrics {
    screenshots: AccountScreenshotMetrics!
    builds: AccountBuildsMetrics!
  }

  input AccountMetricsInput {
    "Filter by project names."
    projectNames: [String!]
    from: DateTime!
    to: DateTime
    groupBy: TimeSeriesGroupBy!
    "IANA time zone the buckets are cut in (e.g. Europe/Paris). Defaults to UTC."
    timeZone: String
  }

  type ScreenshotsCount {
    all: Int!
    neutral: Int!
    storybook: Int!
    "Standalone media uploaded in the period, already counted in the totals above."
    media: MediaUsageCount!
  }

  """
  What standalone media contributed to the screenshot meter.

  Two numbers because they answer two questions: how many images and videos were
  uploaded, and what they cost. A video is 25 units, so a total that jumped is
  not readable without both.
  """
  type MediaUsageCount {
    "Uploads. Every version of a media is an upload, and every upload is billed."
    count: Int!
    "Screenshot units they cost, already included in the totals."
    units: Int!
  }

  "What stops Argos from balancing the tests of an account."
  enum TestBalancingLimit {
    "The spend limit that pauses its builds."
    spend_limit
    "The test minutes its plan includes."
    included_test_minutes
  }

  "Why test minutes are free."
  enum FreeTestMinutesReason {
    "Argos did not split the tests between the shards."
    not_balanced
    "The first balanced runs of a suite are free."
    first_runs
    "Balancing doesn't make the suite enough faster to be billed."
    low_gain
  }

  type FreeTestMinutes {
    reason: FreeTestMinutesReason!
    testMinutes: Int!
  }

  "The test minutes of a suite over the current period of its account."
  type SuiteTestMinutes {
    """
    Null, as is the suite, on the one row that adds up deleted projects and
    those the viewer can't see.
    """
    project: Project
    suite: String
    "The ones that count toward the usage of the account."
    testMinutes: Int!
    "The free ones, by reason. Empty when the suite has none."
    freeTestMinutes: [FreeTestMinutes!]!
  }

  "The test minutes of an account over its current period."
  type AccountTestMinutes {
    "Used so far, free ones left out."
    used: Int!
    "Null when the plan states none."
    included: Int
    "Cost of those used beyond the included ones, in the plan's currency."
    additionalCost: Float!
    "False on an account that pays nothing for them, however many it uses."
    charged: Boolean!
    "Whether Argos stops balancing past the included ones, as on Hobby."
    capped: Boolean!
    "The limit it reached: its runner splits the tests of new commits itself."
    limitedBy: TestBalancingLimit
    "By suite, those that count first, then the free ones."
    suites: [SuiteTestMinutes!]!
  }

  interface Account implements Node {
    id: ID!
    stripeCustomerId: String
    stripeClientReferenceId: String!
    consumptionRatio: Float!
    currentPeriodScreenshots: ScreenshotsCount!
    additionalScreenshotsCost: Float!
    "What the spend limit counts: additional screenshots and test minutes."
    additionalUsageCost: Float!
    includedScreenshots: Int!
    testMinutes: AccountTestMinutes!
    slug: String!
    name: String
    plan: Plan
    periodStartDate: DateTime
    periodEndDate: DateTime
    subscription: AccountSubscription
    subscriptionStatus: AccountSubscriptionStatus
    canExtendTrial: Boolean!
    hasForcedPlan: Boolean!
    permissions: [AccountPermission!]!
    projects(after: Int = 0, first: Int = 30): ProjectConnection!
    "List all tests across the account's visible projects, sorted by flakiness."
    tests(
      after: Int = 0
      first: Int = 30
      period: MetricsPeriod!
      filters: TestsFilterInput
    ): TestConnection!
    avatar: AccountAvatar!
    gitlabAccessToken: String
    gitlabBaseUrl: String
    glNamespaces: GlApiNamespaceConnection
    slackInstallation: SlackInstallation
    msTeamsWebhooks: [MsTeamsWebhook!]!
    discordWebhooks: [DiscordWebhook!]!
    githubAccount: GithubAccount
    "The Grok Origin installation linked to the account."
    originInstallation: OriginInstallation
    "URL to install the Argos app on Grok Origin for this account, admins only."
    originInstallUrl: String
    metrics(input: AccountMetricsInput!): AccountMetrics!
    meteredSpendLimitByPeriod: Int
    blockWhenSpendLimitIsReached: Boolean!
    "Invoices raised on the account, most recent first. Admins only."
    invoices(after: Int = 0, first: Int = 20): InvoiceConnection!
    "The invoice to come, previewed from Stripe at read time. Admins only."
    upcomingInvoice: UpcomingInvoice
    """
    The latest invoice the account still owes, which holds back a new
    subscription until it is paid. Null for who does not manage billing.
    """
    unpaidInvoice: Invoice
  }

  input UpdateAccountInput {
    id: ID!
    name: String
    slug: String
    gitlabAccessToken: String
    meteredSpendLimitByPeriod: Int
    blockWhenSpendLimitIsReached: Boolean
  }

  input UninstallSlackInput {
    accountId: ID!
  }

  input SyncOriginInstallationInput {
    accountId: ID!
  }

  input DisconnectGitHubAuthInput {
    accountId: ID!
  }

  input DisconnectGitLabAuthInput {
    accountId: ID!
  }

  input DisconnectGoogleAuthInput {
    accountId: ID!
  }

  input AuthFromEmailInput {
    email: String!
    code: String!
  }

  type AuthPayload {
    creation: Boolean!
    hasAutoInvite: Boolean!
  }

  extend type Query {
    "Get Account by slug"
    account(slug: String!): Account
    "Get Account by id"
    accountById(id: ID!): Account
    "Get Team by id"
    teamById(id: ID!): Team
  }

  extend type Mutation {
    "Update Account"
    updateAccount(input: UpdateAccountInput!): Account!
    "Uninstall Slack"
    uninstallSlack(input: UninstallSlackInput!): Account!
    "Refresh the repositories reachable through the account's Grok Origin installation"
    syncOriginInstallation(input: SyncOriginInstallationInput!): Account!
    "Disconnect GitHub Account"
    disconnectGitHubAuth(input: DisconnectGitHubAuthInput!): Account!
    "Disconnect GitLab Account"
    disconnectGitLabAuth(input: DisconnectGitLabAuthInput!): Account!
    "Disconnect Google Account"
    disconnectGoogleAuth(input: DisconnectGoogleAuthInput!): Account!
    "Request a signup with an email"
    requestEmailSignup(email: String!): Boolean!
    "Request a login with an email"
    requestEmailSignin(email: String!): Boolean!
    "Authenticate from email"
    authenticateWithEmail(input: AuthFromEmailInput!): AuthPayload!
  }

  type AccountChangeEvent {
    account: Account!
  }

  extend type Subscription {
    "Emitted with the account when the subscription starts, then whenever its name, slug or avatar set on Argos changes"
    accountChanged(accountId: ID!): AccountChangeEvent!
  }
`;

/**
 * The projects of an account the viewer may see, null when they may see them
 * all. An account is reachable from any of its public projects, and what adds
 * up its projects names every one of them, private ones included.
 */
async function getViewerProjectIds(
  account: Account,
  ctx: Context,
): Promise<string[] | null> {
  if (!ctx.auth) {
    throw unauthenticated();
  }
  return getRestrictedVisibleProjectIds({ account, auth: ctx.auth }).catch(
    (error: unknown) => {
      throw toGraphQLError(error);
    },
  );
}

async function accountByIdResolver(
  _root: unknown,
  args: { id: string },
  ctx: Context,
) {
  if (!ctx.auth) {
    return null;
  }

  if (!isValidPgBigInt(args.id)) {
    return null;
  }

  const account = await Account.query().findById(args.id);
  if (!account) {
    return null;
  }
  return checkAccountVisible(account, ctx);
}

/**
 * The account when the viewer may see it, `null` otherwise. A member kept out
 * by the team's required sign-in method is told to sign in with it instead.
 */
async function checkAccountVisible(
  account: Account,
  ctx: Context,
): Promise<Account | null> {
  const permissions = await account.$getPermissions(ctx.auth);
  if (!permissions.includes("view")) {
    await assertTeamAuthMethodSatisfied(account, ctx.auth);
    return null;
  }
  return account;
}

const SPEND_LIMIT_FIELDS = new Set<string>([
  "meteredSpendLimitByPeriod",
  "blockWhenSpendLimitIsReached",
] satisfies (keyof IUpdateAccountInput)[]);

/**
 * Whether `input` changes the spend limit and nothing else: the one update a
 * billing member may make. Everything else on the account is administration.
 */
function checkIsSpendLimitUpdate(input: Record<string, unknown>): boolean {
  const fields = Object.keys(input);
  return (
    fields.length > 0 && fields.every((field) => SPEND_LIMIT_FIELDS.has(field))
  );
}

/**
 * What an account update records: a rename, a new URL, GitLab connected or
 * disconnected. Read before patching, which mutates the instance in place.
 */
type AccountUpdate = Partial<
  Pick<Account, "name" | "slug" | "gitlabAccessToken">
>;

function getAccountUpdateEntries(
  account: Account,
  data: AccountUpdate,
): AuditEntry[] {
  const accountId = account.id;
  const entries: AuditEntry[] = [];
  if (data.name !== undefined && data.name !== account.name) {
    entries.push({
      action: "team.renamed",
      accountId,
      data: { from: account.name, to: data.name },
    });
  }
  if (data.slug !== undefined && data.slug !== account.slug) {
    entries.push({
      action: "team.slug_changed",
      accountId,
      data: { from: account.slug, to: data.slug },
    });
  }
  if (data.gitlabAccessToken !== undefined) {
    entries.push({
      action: data.gitlabAccessToken
        ? "gitlab.connected"
        : "gitlab.disconnected",
      accountId,
    });
  }
  return entries;
}

export const commonAccountResolvers: IResolvers["Team"] = {
  stripeClientReferenceId: (account, _args, ctx) => {
    if (!ctx.auth) {
      throw unauthenticated();
    }
    return encodeStripeClientReferenceId({
      accountId: account.id,
      subscriberId: ctx.auth.user.id,
    });
  },
  projects: async (account, args, ctx) => {
    const { auth } = ctx;
    if (!auth) {
      throw unauthenticated();
    }
    const query = queryAccountProjects({
      account,
      visibility: await getProjectVisibility({ account, auth }),
    });
    if (!query) {
      await assertTeamAuthMethodSatisfied(account, auth);
      throw unauthenticated();
    }
    const result = await query.range(args.after, args.after + args.first - 1);
    return paginateResult({
      after: args.after,
      first: args.first,
      result,
    });
  },
  tests: async (account, { first, after, period, filters }, ctx) => {
    const { auth } = ctx;
    if (!auth) {
      throw unauthenticated();
    }
    const projectIds = await getVisibleProjectIds({
      account,
      auth,
    });
    if (projectIds.length === 0) {
      return {
        pageInfo: { totalCount: 0, hasNextPage: false, isEmpty: true },
        edges: [],
      };
    }
    const result = await queryActiveTests({
      projectIds,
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
  consumptionRatio: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getCurrentPeriodConsumptionRatio();
  },
  currentPeriodScreenshots: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getCurrentPeriodScreenshots();
  },
  additionalScreenshotsCost: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getAdditionalScreenshotCost();
  },
  additionalUsageCost: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getAdditionalUsageCost();
  },
  testMinutes: (account) => account,
  invoices: async (account, args, ctx) => {
    await assertAccountPermission(account, ctx.auth, "billing");
    if (!account.stripeCustomerId) {
      return {
        pageInfo: { totalCount: 0, hasNextPage: false, isEmpty: true },
        edges: [],
      };
    }
    const result = await StripeInvoice.query()
      .where("stripeCustomerId", account.stripeCustomerId)
      .orderBy("stripeCreatedAt", "desc")
      // Two invoices raised in the same second would otherwise order freely,
      // and a page boundary falling between them would repeat or skip one.
      .orderBy("id", "desc")
      .range(args.after, args.after + args.first - 1);
    return paginateResult({ result, after: args.after, first: args.first });
  },
  upcomingInvoice: async (account, _args, ctx) => {
    await assertAccountPermission(account, ctx.auth, "billing");
    return getUpcomingInvoice(account);
  },
  unpaidInvoice: async (account, _args, ctx) => {
    if (!ctx.auth) {
      return null;
    }
    const permissions = await account.$getPermissions(ctx.auth);
    if (!permissions.includes("billing")) {
      return null;
    }
    return getUnpaidInvoice(account);
  },
  includedScreenshots: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getIncludedScreenshots();
  },
  periodStartDate: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getCurrentPeriodStartDate();
  },
  periodEndDate: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getCurrentPeriodEndDate();
  },
  subscription: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getActiveSubscription();
  },
  subscriptionStatus: async (account, _args, ctx) => {
    const status = await ctx.loaders.AccountSubscriptionStatusByAccountId.load(
      account.id,
    );
    return status as IAccountSubscriptionStatus;
  },
  hasForcedPlan: async (account) => {
    return account.forcedPlanId !== null;
  },
  plan: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.getPlan();
  },
  permissions: async (account, _args, ctx) => {
    const permissions = await account.$getPermissions(ctx.auth);
    return permissions as IAccountPermission[];
  },
  gitlabAccessToken: async (account, _args, ctx) => {
    if (!account.gitlabAccessToken) {
      return null;
    }
    const permissions = await account.$getPermissions(ctx.auth);
    if (!permissions.includes("admin")) {
      return `••••••••`;
    }
    return account.gitlabAccessToken;
  },
  avatar: async (account, _args, ctx) => {
    return getAccountAvatar(account, ctx.loaders);
  },
  glNamespaces: async (account, _args, ctx) => {
    // Listed with the account's own GitLab token, which reaches namespaces no
    // visitor of a public project should learn about.
    const permissions = await account.$getPermissions(ctx.auth);
    if (!permissions.includes("admin")) {
      return null;
    }
    const client = await getGitlabClientFromAccount(account, {
      mode: "manual",
    });
    if (!client) {
      return null;
    }
    // Listing namespaces hits the GitLab API and can fail for reasons we can't
    // control (transient 5xx, rate limiting, network). Degrade to `null` rather
    // than throwing a field error: with the default `errorPolicy: "none"`, a
    // GraphQL error makes Apollo discard the whole response, which then surfaces
    // client-side as a `MissingFieldError` and crashes the New Project page. The
    // frontend already treats `null` as "no namespaces" and shows the GitLab
    // setup prompt.
    try {
      const namespaces = await client.Namespaces.all();
      return {
        edges: namespaces,
        pageInfo: {
          hasNextPage: false,
          totalCount: namespaces.length,
          isEmpty: namespaces.length === 0,
        },
      };
    } catch {
      return null;
    }
  },
  slackInstallation: async (account, _args, ctx) => {
    if (!account.slackInstallationId) {
      return null;
    }
    return ctx.loaders.SlackInstallation.load(account.slackInstallationId);
  },
  msTeamsWebhooks: async (account, _args, ctx) => {
    return ctx.loaders.MsTeamsWebhooksByAccountId.load(account.id);
  },
  discordWebhooks: async (account, _args, ctx) => {
    return ctx.loaders.DiscordWebhooksByAccountId.load(account.id);
  },
  originInstallation: async (account, _args, ctx) => {
    if (!checkOriginEnabled(ctx.auth?.user)) {
      return null;
    }
    if (!account.originInstallationId) {
      return null;
    }
    // Origin repositories are never public, and the installation exposes every
    // one it reaches — so this is admin-only, like the install URL below.
    const permissions = await account.$getPermissions(ctx.auth);
    if (!permissions.includes("admin")) {
      return null;
    }
    const installation = await ctx.loaders.OriginInstallation.load(
      account.originInstallationId,
    );
    invariant(installation);
    if (installation.deleted) {
      return null;
    }
    return installation;
  },
  originInstallUrl: async (account, _args, ctx) => {
    if (!checkOriginEnabled(ctx.auth?.user)) {
      return null;
    }
    if (!config.get("origin.appId")) {
      return null;
    }
    const permissions = await account.$getPermissions(ctx.auth);
    if (!permissions.includes("admin")) {
      return null;
    }
    return getOriginInstallUrl({
      state: signInstallState("origin-install", { accountId: account.id }),
    });
  },
  githubAccount: async (account, _args, ctx) => {
    if (!account.githubAccountId) {
      return null;
    }
    return ctx.loaders.GithubAccount.load(account.githubAccountId);
  },
  metrics: async (account, args, ctx) => {
    const visibleProjectIds = await getViewerProjectIds(account, ctx);
    try {
      return await getAccountMetrics({
        accountId: account.id,
        visibleProjectIds,
        projectNames: args.input.projectNames,
        from: args.input.from,
        to: args.input.to,
        groupBy: args.input.groupBy,
        timeZone: args.input.timeZone,
      });
    } catch (error) {
      throw toGraphQLError(error);
    }
  },
  canExtendTrial: async (account) => {
    const manager = account.$getSubscriptionManager();
    return manager.checkCanExtendTrial();
  },
};

export const resolvers: IResolvers = {
  AccountTestMinutes: {
    used: async (account) => {
      const manager = account.$getSubscriptionManager();
      return manager.getCurrentPeriodTestMinutes();
    },
    included: async (account) => {
      const manager = account.$getSubscriptionManager();
      return manager.getIncludedTestMinutes();
    },
    additionalCost: async (account) => {
      const manager = account.$getSubscriptionManager();
      const { cost } = await manager.getAdditionalTestMinutes();
      return cost;
    },
    charged: async (account) => {
      const manager = account.$getSubscriptionManager();
      return manager.checkIsChargedForTestMinutes();
    },
    capped: async (account) => {
      const capped = await getCappedTestMinutes(account);
      return capped !== null;
    },
    limitedBy: (account) => getTestBalancingLimit(account),
    suites: async (account, _args, ctx) => {
      const visibleProjectIds = await getViewerProjectIds(account, ctx);
      return getSuiteTestMinutes({ account, visibleProjectIds });
    },
  },
  Account: {
    __resolveType: (account) => {
      switch (account.type) {
        case "team":
          return "Team";
        case "user":
          return "User";
        default:
          assertNever(account.type);
      }
    },
  },
  Query: {
    account: async (_root, args, ctx) => {
      if (!ctx.auth) {
        return null;
      }
      const account = await Account.query().findOne({ slug: args.slug });
      if (!account) {
        return null;
      }
      return checkAccountVisible(account, ctx);
    },
    accountById: accountByIdResolver,
    teamById: accountByIdResolver,
  },
  Subscription: {
    accountChanged: {
      // Authorize before opening the stream so an unpermitted subscription is
      // rejected upfront rather than after the first event.
      subscribe: async (_root, args, ctx) => {
        const account = await accountByIdResolver(
          null,
          { id: args.accountId },
          ctx,
        );
        if (!account) {
          throw notFound("Account not found");
        }
        return watchAccount(account.id);
      },
      resolve: async (
        _change: unknown,
        args: ISubscriptionAccountChangedArgs,
      ) => {
        const account = await Account.query().findById(args.accountId);
        if (!account) {
          throw notFound("Account not found");
        }
        return { account };
      },
    },
  },
  Mutation: {
    updateAccount: async (_root, args, ctx) => {
      const { id, ...input } = args.input;
      const account = await getAccountWithPermission({
        id,
        auth: ctx.auth,
        permission: checkIsSpendLimitUpdate(input) ? "billing" : "admin",
      });

      const data: AccountUpdate = {};

      if (input.slug && account.slug !== input.slug) {
        try {
          await checkAccountSlug(input.slug);
        } catch (error: unknown) {
          if (error instanceof Error) {
            throw badUserInput(error.message, { field: "slug" });
          }
          throw error;
        }
        data.slug = input.slug;
      }

      if (input.name !== undefined) {
        // `null` clears the name, which the column allows; anything else has to
        // fit it, or the model rejects it as an error nothing maps.
        try {
          if (input.name === null) {
            data.name = null;
          } else if (account.type === "team") {
            data.name = parseTeamName(input.name);
          } else {
            data.name = parseAccountName(input.name);
          }
        } catch (error) {
          throw toGraphQLError(error);
        }
      }

      if (
        input.gitlabAccessToken !== undefined &&
        account.gitlabAccessToken !== input.gitlabAccessToken
      ) {
        data.gitlabAccessToken = input.gitlabAccessToken;

        if (input.gitlabAccessToken) {
          const gitlabClient = getGitlabClient({
            accessToken: input.gitlabAccessToken,
            baseUrl: account.gitlabBaseUrl,
          });
          try {
            const res = await gitlabClient.PersonalAccessTokens.show();
            if (!res.scopes?.includes("api")) {
              throw badUserInput(
                "The provided GitLab access token does not have the `api` scope. Please create a new one with the `api` scope.",
                {
                  code: "MISSING_GITLAB_ACCESS_TOKEN_SCOPE",
                  field: "gitlabAccessToken",
                },
              );
            }
          } catch (error: unknown) {
            if (error instanceof GitbeakerRequestError) {
              if (error.cause?.response.status === 404) {
                throw badUserInput(
                  "The provided GitLab access token does not exist.",

                  {
                    code: "GITLAB_ACCESS_TOKEN_NOT_FOUND",
                    field: "gitlabAccessToken",
                  },
                );
              }
              if (error.cause?.response.status === 401) {
                throw badUserInput(
                  "The provided GitLab access token is not valid.",
                  {
                    code: "INVALID_GITLAB_ACCESS_TOKEN",
                    field: "gitlabAccessToken",
                  },
                );
              }
            }
            throw error;
          }
        }
      }

      const actor = assertAuth(ctx.auth);
      const accountWithSpendManagement = await updateSpendManagement({
        account,
        actor,
        meteredSpendLimitByPeriod: input.meteredSpendLimitByPeriod,
        blockWhenSpendLimitIsReached:
          input.blockWhenSpendLimitIsReached ?? undefined,
      });
      if (Object.keys(data).length === 0) {
        return accountWithSpendManagement;
      }
      const entries = getAccountUpdateEntries(account, data);
      const updatedAccount = await transaction(async (trx) => {
        const updatedAccount = await accountWithSpendManagement
          .$query(trx)
          .patchAndFetch(data);
        await recordAuditTrails({ trx, actor, entries });
        return updatedAccount;
      });
      if (data.name !== undefined || data.slug !== undefined) {
        await publishAccountChanged(account.id);
      }

      return updatedAccount;
    },
    uninstallSlack: async (_root, args, ctx) => {
      const { accountId } = args.input;
      const account = await getAdminAccount({
        id: accountId,
        auth: ctx.auth,
      }).then((account) => account.$fetchGraph("slackInstallation"));
      const { slackInstallation } = account;
      if (!slackInstallation) {
        return account;
      }
      // After the fact: the uninstall calls Slack, which no transaction should
      // wait on.
      await uninstallSlackInstallation(boltApp, slackInstallation);
      await recordAuditTrail({
        actor: assertAuth(ctx.auth),
        action: "slack.disconnected",
        accountId: account.id,
        data: { workspace: slackInstallation.teamName },
      });
      return account.$query();
    },
    syncOriginInstallation: async (_root, args, ctx) => {
      if (!checkOriginEnabled(ctx.auth?.user)) {
        throw forbidden();
      }
      const { accountId } = args.input;
      const account = await getAdminAccount({
        id: accountId,
        auth: ctx.auth,
      });
      if (!account.originInstallationId) {
        return account;
      }
      await originInstallationSyncJob.push(account.originInstallationId);
      return account.$query();
    },
    disconnectGitHubAuth: async (_root, args, ctx) => {
      const { accountId } = args.input;
      const account = await getAdminAccount({
        id: accountId,
        auth: ctx.auth,
      });
      return disconnectGitHubAuth(account);
    },
    disconnectGitLabAuth: async (_root, args, ctx) => {
      const { accountId } = args.input;
      const account = await getAdminAccount({
        id: accountId,
        auth: ctx.auth,
      });
      return disconnectGitLabAuth(account);
    },
    disconnectGoogleAuth: async (_root, args, ctx) => {
      const { accountId } = args.input;
      const account = await getAdminAccount({
        id: accountId,
        auth: ctx.auth,
      });
      return disconnectGoogleAuth(account);
    },
    requestEmailSignup: async (_root, args, ctx) => {
      const { email } = args;

      await requestEmailSignup({
        email,
        requestLocation: ctx.requestLocation,
      });

      return true;
    },
    requestEmailSignin: async (_root, args, ctx) => {
      const { email } = args;

      await requestEmailSignin({
        email,
        requestLocation: ctx.requestLocation,
      });

      return true;
    },
    authenticateWithEmail: async (_root, args, ctx) => {
      const { email, code } = args.input;

      try {
        const { account, creation } = await authenticateWithEmail({
          email,
          code,
        });

        invariant(account.userId, "Expected account to have userId");
        invariant(ctx.req && ctx.res, "Login is only available over HTTP");

        return completeLogin({
          req: ctx.req,
          res: ctx.res,
          userId: account.userId,
          method: "email",
          creation,
        });
      } catch (error) {
        if (error instanceof HTTPError) {
          if (error.code === "ACCOUNT_LOCKED") {
            throw badUserInput(error.message, {
              field: "code",
              code: error.code,
            });
          }
          if (error.code === "INVALID_EMAIL_VERIFICATION_CODE") {
            throw badUserInput(error.message, {
              field: "code",
              code: error.code,
            });
          }
        }
        throw toGraphQLError(error);
      }
    },
  },
};
