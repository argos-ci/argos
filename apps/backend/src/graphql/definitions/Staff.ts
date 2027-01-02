import { ADD_ONS } from "@argos/schemas/add-ons";
import {
  checkCanForcePlan,
  checkHasSubscriptionStatus,
} from "@argos/schemas/subscription-status";
import { addDays, diffInCalendarDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import { captureException } from "@sentry/node";
import gqlTag from "graphql-tag";

import config from "@/config";
import {
  Account,
  Plan,
  StripeInvoice,
  Subscription,
  TeamUser,
  UserEmail,
} from "@/database/models";
import type { AccountSubscriptionStatus } from "@/database/models/Account";
import { RUNNING_SUBSCRIPTION_STATUSES } from "@/database/models/Subscription";
import { getStaffEnterprise } from "@/database/services/enterprise-offer";
import {
  getInvoicedAmount,
  getPeriodAmount,
} from "@/database/services/period-amount";
import {
  getAccountBillings,
  getRunningPeriod,
  type AccountBilling,
} from "@/database/services/period-usage";
import { getStaffAcquisition } from "@/database/services/staff-acquisition";
import { getStaffCancellations } from "@/database/services/staff-cancellations";
import { getStaffTrialSubscriber } from "@/database/services/staff-trial";
import {
  logTeamOutreach,
  markTeamOutreach,
  unmarkTeamOutreach,
} from "@/database/services/team-outreach";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { formatDiscordLink, notifyDiscord } from "@/discord";
import {
  cancelStripeSubscription,
  createStripeTrialSubscription,
  extendStripeTrial,
  getCustomerIdFromUserAccount,
} from "@/stripe";
import {
  getStaffRevenue,
  getStaffRevenueMonthTeams,
  MAX_MONTHS,
  MirrorCoverageError,
} from "@/stripe/revenue";
import { getAccountTestResultUsage } from "@/test-report/usage";

import {
  ICurrency,
  type IAccountSubscriptionStatus,
  type IPlanInterval,
  type IResolvers,
  type IStaffTeamOrderBy,
} from "../__generated__/resolver-types";
import type { Context } from "../context";
import type { AccountActivation } from "../loaders";
import { badUserInput, forbidden, notFound, unauthenticated } from "../util";
import { paginateResult } from "./PageInfo";
import { teamMemberResolvers } from "./Team";

/** Every staff entry point opens with this — the check lives in one place. */
function assertStaff(ctx: Context): asserts ctx is Context & {
  auth: NonNullable<Context["auth"]>;
} {
  if (!ctx.auth) {
    throw unauthenticated();
  }
  if (!ctx.auth.user.staff) {
    throw forbidden();
  }
}

/**
 * Reads one field off the activation aggregate. The loader batches and caches,
 * so selecting all four costs a single query.
 */
function activationField<Key extends keyof AccountActivation>(key: Key) {
  return async (
    account: { id: string },
    _args: unknown,
    ctx: Context,
  ): Promise<AccountActivation[Key]> => {
    const activation = await ctx.loaders.AccountActivationByAccountId.load(
      account.id,
    );
    return activation[key];
  };
}

const { gql } = gqlTag;

/**
 * Upper bound on the trial pipeline window. Each returned team drives an
 * aggregate over `projects` joined to `builds`, so an unbounded window would
 * scan the whole build history.
 */
const MAX_TRIAL_PIPELINE_DAYS = 365;

/** How the staff team page lists members: owners first. */
const LEVEL_ORDER: Record<TeamUser["userLevel"], number> = {
  owner: 0,
  billing: 1,
  member: 2,
  contributor: 3,
};

/** Upper bound on the cancellations window, which reads the invoice mirror. */
const MAX_CANCELLATIONS_DAYS = 365;

/** Upper bound on the acquisition window, which reads every signup in it. */
const MAX_ACQUISITION_DAYS = 730;

/** Upper bound on the test usage window: a year and its leap day. */
const MAX_TEST_USAGE_DAYS = 366;

/**
 * How far out staff may set a trial's end, counted from today whether the
 * trial is started or extended. Stripe's own bound is 730 days.
 */
const MAX_STAFF_TRIAL_DAYS = 365;

/** The end of a running trial, null when the subscription is not one. */
function getRunningTrialEnd(subscription: Subscription | null): Date | null {
  if (subscription?.status !== "trialing" || !subscription.trialEndDate) {
    return null;
  }
  return new Date(subscription.trialEndDate);
}

/**
 * Refuse days a staff trial cannot be given: none at all, or so many that the
 * trial would end past `MAX_STAFF_TRIAL_DAYS` from today.
 */
function assertStaffTrialDays(args: { from: Date; days: number }) {
  const { from, days } = args;
  if (days < 1) {
    throw badUserInput("Add at least one day.", { field: "days" });
  }
  if (addDays(from, days) > addDays(new Date(), MAX_STAFF_TRIAL_DAYS)) {
    throw badUserInput(
      `A trial can end at most ${MAX_STAFF_TRIAL_DAYS} days from today.`,
      { field: "days" },
    );
  }
}

/** The team a staff mutation on its plan acts on. */
async function getStaffTeamAccount(teamAccountId: string): Promise<Account> {
  const teamAccount = await Account.query()
    .findById(teamAccountId)
    .throwIfNotFound();
  if (!teamAccount.teamId) {
    throw badUserInput("Account is not a team.");
  }
  return teamAccount;
}

/**
 * Tell Discord, where every other subscription event of the team lands, that
 * staff changed its plan or its trial: Stripe's own events do not say who did
 * it.
 */
async function notifyStaffPlanChange(args: {
  teamAccount: Account;
  staffEmail: string | null;
  action: string;
}) {
  const { teamAccount, staffEmail, action } = args;
  const teamUrl = new URL(`/${teamAccount.slug}`, config.get("server.url"))
    .href;
  const team = formatDiscordLink(teamAccount.displayName, teamUrl);
  await notifyDiscord({
    content: `${action} for ${team} by staff (${staffEmail ?? "unknown email"})`,
  }).catch((error) => {
    captureException(error);
  });
}

async function forcePlan(teamAccount: Account, planId: string): Promise<Plan> {
  const manager = teamAccount.$getSubscriptionManager();
  const [plan, subscriptionStatus, trial] = await Promise.all([
    isValidPgBigInt(planId) ? Plan.query().findById(planId) : null,
    manager.getSubscriptionStatus(),
    manager.getActiveSubscription(),
  ]);

  if (!plan) {
    throw notFound("Plan not found.");
  }
  const hasForcedPlan = teamAccount.forcedPlanId !== null;
  if (!checkCanForcePlan({ hasForcedPlan, subscriptionStatus })) {
    throw badUserInput("This team already has a subscription.");
  }

  // Left running, the trial would convert and charge the team as soon as its
  // customer has a card, which can be added for another team.
  if (trial) {
    invariant(trial.stripeSubscriptionId, "a trial is a Stripe subscription");
    await cancelStripeSubscription(trial.stripeSubscriptionId);
  }

  await teamAccount.$query().patch({ forcedPlanId: plan.id });
  return plan;
}

async function removeForcedPlan(teamAccount: Account): Promise<Plan> {
  if (teamAccount.forcedPlanId === null) {
    throw badUserInput("This team is not on a forced plan.");
  }
  const plan = await teamAccount.$getSubscriptionManager().getPlan();
  invariant(plan, "forced plan not found");
  await teamAccount.$query().patch({ forcedPlanId: null });
  return plan;
}

/**
 * Upper bound on a directory page.
 *
 * Every row returned costs a billing lookup, so the page size is what bounds
 * the work an unbounded directory can be asked to do.
 */
const MAX_STAFF_TEAMS_PAGE_SIZE = 100;

/**
 * Orderings the database can apply on its own.
 *
 * The amount orderings are absent on purpose: what a team bills is not a column
 * but the result of pricing its periods, so it cannot be reached from an `ORDER
 * BY` without restating the billing rules in SQL. They are ordered in
 * `filterAndOrderAccounts` instead, against the same computation the page
 * displays.
 */
const DB_ORDERINGS: Partial<Record<IStaffTeamOrderBy, string>> = {
  NAME_ASC: `coalesce(name, slug) asc`,
  NAME_DESC: `coalesce(name, slug) desc`,
  CREATED_ASC: `accounts."createdAt" asc, accounts.id asc`,
  CREATED_DESC: `accounts."createdAt" desc, accounts.id desc`,
  // Counted per row rather than joined and grouped: the directory is a few
  // hundred teams and `team_users_teamid_index` answers each count outright,
  // whereas a group-by would have to carry every other column through it.
  MEMBERS_ASC: `(select count(*) from team_users where team_users."teamId" = accounts."teamId") asc`,
  MEMBERS_DESC: `(select count(*) from team_users where team_users."teamId" = accounts."teamId") desc`,
};

/** Which period an amount ordering reads, and which way it runs. */
const AMOUNT_ORDERINGS: Partial<
  Record<IStaffTeamOrderBy, { period: "previous" | "current"; desc: boolean }>
> = {
  PREVIOUS_PERIOD_ASC: { period: "previous", desc: false },
  PREVIOUS_PERIOD_DESC: { period: "previous", desc: true },
  CURRENT_PERIOD_ASC: { period: "current", desc: false },
  CURRENT_PERIOD_DESC: { period: "current", desc: true },
};

/**
 * Narrow a batch of teams to a plan, an interval and a subscription state, then
 * order them by what they bill.
 *
 * Teams that bill nothing sort below every billed one whichever way the column
 * runs — ascending, they would otherwise fill the first page with rows that
 * have no amount at all, which is never what the column is being asked.
 */
function filterAndOrderAccounts(input: {
  accounts: Account[];
  billings: Map<string, AccountBilling>;
  statuses: Map<string, AccountSubscriptionStatus | null>;
  orderBy: IStaffTeamOrderBy;
  planName: string | null;
  interval: IPlanInterval | null;
  status: IAccountSubscriptionStatus | null;
}): Account[] {
  const { accounts, billings, statuses, orderBy, planName, interval, status } =
    input;

  let candidates = accounts;

  if (planName) {
    candidates = candidates.filter(
      (account) => billings.get(account.id)?.plan?.name === planName,
    );
  }

  if (interval) {
    candidates = candidates.filter(
      (account) => billings.get(account.id)?.plan?.interval === interval,
    );
  }

  if (status) {
    candidates = candidates.filter(
      (account) => statuses.get(account.id) === status,
    );
  }

  const amountOrdering = AMOUNT_ORDERINGS[orderBy];

  // A filter under a column ordering: the narrowing above preserves the order
  // the database already applied, so there is nothing to sort.
  if (!amountOrdering) {
    return candidates;
  }

  const amountByAccountId = new Map(
    candidates.map((account) => {
      const billing = billings.get(account.id);
      return [
        account.id,
        billing ? getPeriodAmount(billing, amountOrdering.period) : null,
      ];
    }),
  );

  return [...candidates].sort((left, right) => {
    const leftAmount = amountByAccountId.get(left.id) ?? null;
    const rightAmount = amountByAccountId.get(right.id) ?? null;

    if (leftAmount === null || rightAmount === null) {
      if (leftAmount === rightAmount) {
        return getDisplayName(left).localeCompare(getDisplayName(right));
      }
      return leftAmount === null ? 1 : -1;
    }

    // Tied amounts fall back to the name so the order is total, and a page
    // boundary cannot show the same team twice.
    if (leftAmount === rightAmount) {
      return getDisplayName(left).localeCompare(getDisplayName(right));
    }

    return amountOrdering.desc
      ? rightAmount - leftAmount
      : leftAmount - rightAmount;
  });
}

/** Alphabetical, and the smallest first among the plans sharing a name. */
function sortPlans(plans: Plan[]): Plan[] {
  return plans.toSorted(
    (left, right) =>
      left.displayName.localeCompare(right.displayName) ||
      left.includedScreenshots - right.includedScreenshots,
  );
}

/** What the directory shows for a team, which is what it is ordered by. */
function getDisplayName(account: Account): string {
  return (account.name || account.slug || "").toLowerCase();
}

export const typeDefs = gql`
  "An owner of a team, as needed to write to them."
  type TeamStaffOwner {
    id: ID!
    name: String
    email: String
    "Where the owner said they found Argos. Null when never asked, or skipped."
    signupSource: SignupSource
    "Free-text answer given alongside the \`other\` source."
    signupSourceDetail: String
    "The channel the campaign or site that first brought the owner counts under."
    signupChannel: AcquisitionChannel!
  }

  "A member of a team, with what staff reads to tell who is active."
  type TeamStaffMember {
    id: ID!
    user: User!
    level: TeamUserLevel!
    "When the user joined the team."
    joinedAt: DateTime!
    """
    When the user last used the web app, to within ten minutes. Null when they
    have not signed in since sessions were introduced, in June 2026.
    """
    lastSeenAt: DateTime
  }

  "Trace of a staff member reaching out to a team."
  type TeamStaffContact {
    id: ID!
    date: DateTime!
    "The staff member who reached out. Null once their account is deleted."
    user: User
  }

  """
  Why a subscription stopped, in Stripe's \`cancellation_details.reason\`
  vocabulary.
  """
  enum SubscriptionCancellationReason {
    "The subscriber asked for it"
    cancellation_requested
    "Stripe stopped retrying a payment that kept failing"
    payment_failed
    "The subscriber disputed a payment"
    payment_disputed
  }

  """
  A team's paid subscription that ended or is scheduled to, as the staff
  cancellations page lists it.
  """
  type StaffCancellation {
    id: ID!
    team: Team!
    plan: Plan!
    provider: AccountSubscriptionProvider!
    "When the subscriber asked to stop. Null when the provider never stated it."
    canceledAt: DateTime
    "When the subscription stops, or stopped."
    endDate: DateTime!
    "Why it stopped. Null when the provider never stated it, as on GitHub."
    cancellationReason: SubscriptionCancellationReason
    "The answer picked in the cancellation survey. Null when none was given."
    cancellationFeedback: SubscriptionCancelReason
    "What came with that answer, in the subscriber's own words."
    cancellationComment: String
    """
    What one month of the subscription was worth, in euros, read off its last
    paid cycle bill: a yearly bill counts a twelfth. Null when it never paid a
    cycle, which is a trial canceled before it converted.
    """
    monthlyRevenue: Float
    """
    Everything the subscription was paid, in euros. Null on GitHub, which
    shares no invoices.
    """
    lifetimeRevenue: Float
    """
    Its last cycle bill, in euros tax excluded, when that one was never paid:
    usually the failed payment that ended it. Null when it was paid, and on
    GitHub, which shares no invoices.
    """
    unpaidBill: Float
    """
    When a staff member wrote to the team about the cancellation, null if
    nobody did.
    """
    staffContactedAt: DateTime
  }

  "The channel a signup counts under, read off where they came from."
  enum AcquisitionChannel {
    google_ads
    chatgpt_ads
    microsoft_ads
    linkedin_ads
    "Ads on any other network, told apart by their UTM source."
    other_ads
    "A link an AI assistant cited, outside its ads."
    ai_assistant
    search
    github
    social
    email
    "A link on any other site."
    referral
    "Tagged with UTM parameters no other channel matches."
    other
    "Recorded at signup with no campaign or referring site."
    direct
    """
    Signed up before tracking started, or added by their team through an
    email invite, SAML or SCIM.
    """
    untracked
  }

  "How many signups went on to try and pay for Argos."
  type StaffAcquisitionFunnel {
    signups: Int!
    "Signups who started a trial, on any team."
    trials: Int!
    "Signups who started a subscription that paid at least one invoice."
    customers: Int!
    """
    What the subscriptions those signups started were paid, in euros, tax
    excluded and net of credit notes.
    """
    revenue: Float!
  }

  type StaffAcquisitionCampaign {
    """
    The source and campaign the touches were tagged with, or the site that
    referred them. Null when there is neither, as on an ad click with no UTM
    parameters.
    """
    label: String
    funnel: StaffAcquisitionFunnel!
  }

  type StaffAcquisitionChannel {
    channel: AcquisitionChannel!
    funnel: StaffAcquisitionFunnel!
    campaigns: [StaffAcquisitionCampaign!]!
  }

  type StaffAcquisitionSource {
    """
    What the signups answered on the welcome page. Null when they skipped the
    question, or were never asked.
    """
    source: SignupSource
    funnel: StaffAcquisitionFunnel!
  }

  type StaffAcquisition {
    total: StaffAcquisitionFunnel!
    """
    By the campaign or site that first brought each signup. Only the channels
    that brought at least one.
    """
    firstTouch: [StaffAcquisitionChannel!]!
    """
    By the last campaign or site before each signup. Only the channels that
    brought at least one.
    """
    lastTouch: [StaffAcquisitionChannel!]!
    "Only the answers given by at least one signup."
    selfReported: [StaffAcquisitionSource!]!
  }

  type StaffTestUsageFramework {
    "The test runner, such as \`playwright\` or \`vitest\`."
    framework: String!
    testResultCount: Float!
    testDurationMs: Float!
  }

  type StaffTestUsageProject {
    project: Project!
    """
    Whether Argos balanced the shards of some of its runs over the days asked.
    Runs are kept 90 days, so it is false for days before that.
    """
    balanced: Boolean!
  }

  "The test results an account ran, the unit Test insights is to be priced on."
  type StaffTestUsage {
    account: Account!
    """
    Tests that ran, each repeat once with its retries. Skipped tests don't
    count.
    """
    testResultCount: Float!
    "What those test results took, retries included, in milliseconds."
    testDurationMs: Float!
    """
    Billable test minutes, those of the runs that started over the days asked.
    Suites Argos doesn't bill are left out.
    """
    billableTestMinutes: Float!
    "By framework, most test results first."
    frameworks: [StaffTestUsageFramework!]!
    "The projects that ran them, most test results first, deleted ones left out."
    projects: [StaffTestUsageProject!]!
  }

  """
  A team on Pro at list prices whose running or previous billing period came
  to $1,500 or more before tax: one the Billing page offers an Enterprise
  plan to, as the staff Enterprise page lists it.
  """
  type StaffEnterpriseOffer {
    "The id of the team's Pro subscription."
    id: ID!
    team: Team!
    "The currency the amounts below are in."
    currency: Currency!
    """
    What the running billing period comes to so far, before tax: the plan,
    its add-ons and the overage counted until now. Null when it has nothing to
    price, as during a trial.
    """
    currentPeriodAmount: Float
    """
    What the previous billing period came to, before tax: its mirrored invoice
    when there is one, the estimate otherwise. Null when the team was not
    billed for it.
    """
    previousPeriodAmount: Float
    """
    When a staff member emailed the team the Enterprise offer, null if nobody
    did.
    """
    staffContactedAt: DateTime
  }

  """
  A team on an Enterprise plan, as the staff Enterprise page lists it: the
  contract it is billed on, and how far its running billing period went.
  """
  type StaffEnterpriseContract {
    "The id of the team's Enterprise subscription."
    id: ID!
    team: Team!
    plan: Plan!
    "The currency the amounts below are in."
    currency: Currency!
    """
    What the contract costs per billing period, a month or a year, before tax,
    as Stripe states it. Null when Stripe has nothing to state.
    """
    amount: Float
    "Screenshots included per billing period. Null when the plan sets none."
    includedScreenshots: Int
    "When the running billing period opened. Null when it is not billed yet."
    periodStart: DateTime
    """
    When the running billing period ends, which is when a yearly contract
    renews. Null when it is not billed yet.
    """
    periodEnd: DateTime
    """
    When the subscription is set to end: the contract does not renew then.
    Null while it renews.
    """
    endDate: DateTime
    """
    Screenshots used since the running billing period opened. Null when the
    plan is not billed by usage.
    """
    periodScreenshots: Int
    """
    What the previous billing period came to, before tax: its mirrored invoice
    when there is one, the estimate otherwise. Null when the team was not
    billed for it.
    """
    previousPeriodAmount: Float
    """
    When a staff member last emailed the team about renewing, during the
    running period. Null if nobody did yet this term.
    """
    renewalEmailedAt: DateTime
  }

  """
  A team staff granted the Enterprise trial plan, as the staff Enterprise page
  lists it. A granted plan's period is the calendar month.
  """
  type StaffEnterpriseTrial {
    "The id of the team account."
    id: ID!
    team: Team!
    "Screenshots the trial plan includes per month."
    includedScreenshots: Int!
    "The first day of the running month."
    periodStart: DateTime!
    "The first day of the next month."
    periodEnd: DateTime!
    "Screenshots used since the running month opened."
    periodScreenshots: Int!
  }

  "What the staff Enterprise page lists."
  type StaffEnterprise {
    "Teams on an Enterprise plan, monthly and yearly."
    contracts: [StaffEnterpriseContract!]!
    "Pro teams the Billing page offers an Enterprise plan to."
    candidates: [StaffEnterpriseOffer!]!
    "Teams on the Enterprise trial plan."
    trials: [StaffEnterpriseTrial!]!
  }

  "One billing period of a team, priced from the usage it accumulated."
  type TeamStaffBillingPeriod {
    from: DateTime!
    "End of the period, or now while it is still running."
    to: DateTime!
    """
    When the period closes, whether or not it has. Unlike \`to\`, this does not
    stop at the moment a running period was read: it is the anniversary the next
    period opens on, which follows the subscription rather than the calendar.
    """
    endsAt: DateTime!
    "False while the period is still accumulating usage."
    closed: Boolean!
    """
    Screenshots consumed over the period (Storybook ones included, and the
    units standalone media uploads are billed as). So it runs above the sum of
    the period's buckets on a project that records video.
    """
    screenshotsCount: Int!
    "Billable test minutes of the period, charged or not."
    testMinutesCount: Int!
    "The overage of the period: additional screenshots and test minutes."
    additionalUsageCost: Float!
    """
    What the overage comes to when the period closes if the team keeps its
    pace, held at the spend limit when it pauses the team's builds. Null on a
    closed period, and during the first day of a running one.
    """
    projectedAdditionalUsageCost: Float
    """
    What Stripe invoiced when the period closed, before tax and net of credit
    notes: the plan, the add-ons and the overage. Null while the period runs,
    and when no such invoice is mirrored.
    """
    invoicedAmount: Float
  }

  "An add-on a team pays for on top of its plan."
  type TeamStaffAddOn {
    label: String!
    "What it costs a month, at its published price."
    monthlyPrice: Float!
  }

  "What a team is consuming, as needed to explain what it is about to pay."
  type TeamStaffPeriodUsage {
    """
    Periods Stripe actually invoices, most recent first: the one still running,
    then the closed ones. Empty while the team is on its trial, whose usage is
    never billed.
    """
    billingPeriods: [TeamStaffBillingPeriod!]!
    """
    Screenshots consumed since the current period opened, billed or not.

    Apart from \`billingPeriods\` because it answers a different question: that
    list is what Stripe invoices, so it is empty on a trial, and a trial is
    precisely when what a team consumes is worth watching.
    """
    currentPeriodScreenshotsCount: Int!
    """
    Share of Storybook screenshots in everything the team ever uploaded, between
    0 and 1. Null when it never uploaded a screenshot at all.
    """
    storybookRatio: Float
    "Storybook screenshots uploaded since the team was created."
    storybookScreenshotsCount: Int!
  }

  """
  Team data reserved to Argos staff.

  Everything staff-only lives under this one type so a single guard covers it:
  adding a field here cannot leak it, whereas a field added directly to \`Team\`
  is public until someone remembers to guard it.
  """
  type TeamStaffInfo {
    projectsCount: Int!
    buildsCount: Int!
    "Screenshots uploaded since the team was created"
    screenshotsCount: Int!
    "When the team got its first build compared to a baseline"
    firstComparisonAt: DateTime
    owners: [TeamStaffOwner!]!
    "Every member of the team, owners first, then by the date they joined."
    members: [TeamStaffMember!]!
    "When a staff member reached out to the team, null if never"
    contact: TeamStaffContact
    """
    The plan the team is on, granted plans included. Null when it has no
    subscription at all, which is most of a trial pipeline.
    """
    plan: Plan
    """
    What the plan costs per billing period, in the subscription's currency, as
    Stripe states it. Null when Stripe has nothing to state: a granted plan, a
    GitHub subscription, or a subscription not synced since Argos started
    reading the amount.
    """
    flatPrice: Float
    """
    The add-ons billed on top of the plan, read off what the team enabled and
    priced at their published amount.
    """
    addOns: [TeamStaffAddOn!]!
    """
    Screenshots included in each billing period before the overage starts: the
    amount the subscription states, and the plan's published one when it states
    none. Null only when there is no plan to fall back to, and for a forced
    usage-based plan, which has no limit.
    """
    includedScreenshots: Int
    "The same for the test minutes. Null when the plan states none."
    includedTestMinutes: Int
    "Billing usage. Null when the team is not on a usage-based plan."
    periodUsage: TeamStaffPeriodUsage
    """
    When the running trial ends. Null when the team is not on a trial.

    A query per team, so meant to be read for one team rather than across the
    directory.
    """
    trialEndsAt: DateTime
  }

  extend type Team {
    "Staff-only data. Null for everyone else."
    staff: TeamStaffInfo
  }

  input SetTeamStaffContactInput {
    teamAccountId: ID!
    contacted: Boolean!
  }

  input SetStaffCancellationContactInput {
    subscriptionId: ID!
    contacted: Boolean!
  }

  input SetStaffEnterpriseOfferContactInput {
    subscriptionId: ID!
    contacted: Boolean!
  }

  input SetStaffEnterpriseRenewalContactInput {
    subscriptionId: ID!
    contacted: Boolean!
  }

  input StartStaffTrialInput {
    teamAccountId: ID!
    "How long the trial lasts, in days."
    days: Int!
  }

  input ExtendStaffTrialInput {
    teamAccountId: ID!
    "Days added to the end of the running trial."
    days: Int!
  }

  input SetStaffTeamForcedPlanInput {
    teamAccountId: ID!
    "The plan to force, or null to remove the forced plan."
    planId: ID
  }

  "How the team directory can be ordered."
  enum StaffTeamOrderBy {
    NAME_ASC
    NAME_DESC
    CREATED_ASC
    CREATED_DESC
    MEMBERS_ASC
    MEMBERS_DESC
    "By what the last closed period came to, teams billing nothing last."
    PREVIOUS_PERIOD_ASC
    PREVIOUS_PERIOD_DESC
    "By what the running period has accrued, teams billing nothing last."
    CURRENT_PERIOD_ASC
    CURRENT_PERIOD_DESC
  }

  "What the teams on one billing interval contributed to a month."
  type StaffRevenueSplit {
    revenue: Float!
    "How many teams contributed."
    teamsCount: Int!
    """
    The part of \`revenue\` invoiced in a currency other than euros, converted
    at the rate Stripe settled it at: the invoice's own payments, or the
    nearest ones in its currency for an invoice paid out of band or not yet.
    """
    foreignRevenue: Float!
    """
    The part of \`foreignRevenue\` converted at the fixed rate instead
    (\`StaffRevenue.fixedEurPerUsd\`), no payment Stripe settled telling one.
    """
    fixedRateRevenue: Float!
  }

  """
  What Argos invoiced over one calendar month.

  Read from the Stripe invoices themselves, line by line, rather than
  recomputed from usage, so the amounts carry what Stripe actually charged
  (negotiated prices, coupons, credit notes) instead of a second pricing engine
  of ours that would have to agree with the first. Amounts exclude tax, are net
  of discounts and credit notes, and are stated in euros, converted at the rate
  Stripe settled each invoice at.
  """
  type StaffRevenueMonth {
    "The first instant of the month, in UTC: what names it on screen."
    month: DateTime!
    "The four splits below, added up."
    revenue: Float!
    """
    The monthly prices invoiced that month, plus the one-offs of teams not
    billed by the year. The teams behind it are read one month at a time, by
    \`staffRevenueMonthTeams\`.
    """
    monthlyPlans: StaffRevenueSplit!
    """
    What the annual contracts contributed to the month: their yearly plans
    amortized, day by day, over the stretch each one pays for: the monthly
    equivalent of the annual book. A renewal weighs on the twelve months it
    covers, and an upsell on the whole contract year it was sold for.
    """
    yearlyPlans: StaffRevenueSplit!
    """
    What the annual contracts were invoiced that month for the usage their
    year ran past its quota: the yearly metered prices, billed at the renewal.
    """
    annualOverage: StaffRevenueSplit!
    """
    What GitHub Marketplace brought in over the month: the subscriptions
    running then, at their plans' list prices, each earning the share of the
    month it was subscribed for. Billed by GitHub rather than invoiced by
    Argos, and counted in \`revenue\` like the ones above it. The figure states
    what the month was worth, whoever raised the bill.
    """
    githubPlans: StaffRevenueSplit!
  }

  "One invoice behind a team's month line."
  type StaffRevenueMonthTeamInvoice {
    "Net of tax and credit notes, in the currency it was raised in."
    amount: Float!
    "The currency it was raised in."
    currency: String!
    "When it was raised."
    invoicedAt: DateTime!
  }

  "An amount in the currency it is stated in."
  type StaffRevenuePrice {
    amount: Float!
    currency: String!
  }

  "What one team was invoiced over a month, one line of the breakdown."
  type StaffRevenueMonthTeam {
    "The team's slug, which names its pages."
    slug: String!
    "The team's display name, when it has one."
    name: String
    "The Stripe customer the invoices were raised on."
    stripeCustomerId: String!
    "What the invoices add up to, in \`currency\`."
    amount: Float!
    "The currency the team is invoiced in. Null when a month mixes several."
    currency: String
    "In euros, like the split it sums into."
    revenue: Float!
    """
    Screenshots the line's amount was raised on: what the team consumed over
    the month for a bill that exists, and what the running period has
    accumulated for one still to come.
    """
    screenshotsCount: Int!
    "Billable test minutes over the same days, charged or not."
    testMinutesCount: Int!
    """
    What the plan itself costs over a period, before any usage. Null when the
    subscription carries no amount, or when the team is no longer billed.

    This and the two below describe the subscription as it stands today, not as
    it stood in the month: they are read to decide what to offer a team next.
    Every other figure on the line is read off the invoice instead, and a plan
    change cannot rewrite it.
    """
    planPrice: StaffRevenuePrice
    "What a period includes before overage is billed, on that same plan."
    includedScreenshots: Int
    "That plan's name, which says whether its quota is worth printing."
    planName: String
    "The invoices the line adds up, newest first. Empty on an estimate."
    invoices: [StaffRevenueMonthTeamInvoice!]!
    """
    When the cycle is expected to raise a bill Stripe has not billed yet, and
    null on every line read from a real invoice.

    Such a line is an estimate read off the usage so far, and it is left out of
    the month's own figures: they report what was invoiced.
    """
    estimatedAt: DateTime
  }

  "One invoice a contract's worth is read from."
  type StaffContractInvoice {
    "Net of tax and credit notes, in the currency it was raised in."
    amount: Float!
    "The currency it was raised in. The contract's total converts it."
    currency: String!
    "True while it is raised but not yet cleared."
    awaitingPayment: Boolean!
    "When it took effect."
    invoicedAt: DateTime!
    """
    The stretch its contract lines pay for: the contract year it was sold
    for, for an upsell raised during it.
    """
    coveredFrom: DateTime!
    coveredUntil: DateTime!
  }

  """
  What a contract's running term has consumed, and where that lands by the
  renewal if it carries on at the rate it has run so far.

  The term rather than the month: a yearly quota resets once a year, so what
  says whether a contract is about to be re-priced is the whole year against
  the whole quota: the question a renewal is negotiated on.
  """
  type StaffContractUsage {
    "The term the figures below are read over, and the day it renews on."
    periodFrom: DateTime!
    periodEndsAt: DateTime!
    "Screenshots consumed since the term opened."
    screenshotsCount: Int!
    "What the term includes before overage is billed."
    includedScreenshots: Int!
    "Billable test minutes since the term opened, charged or not."
    testMinutesCount: Int!
    "Test minutes the term includes. Null when the contract states none."
    includedTestMinutes: Int
    "What the overage run up so far comes to, in euros."
    additionalCost: Float!
    """
    That same overage in the currency Stripe prices it in: what the contract's
    own column adds it to, where the euro figure above is what the page's
    monthly rate is built from.
    """
    additionalPrice: StaffRevenuePrice!
    "Where the count lands by the renewal, at the rate the term has run at."
    projectedScreenshotsCount: Int!
    "Where the test minutes land by the renewal, at the same rate."
    projectedTestMinutesCount: Int!
    "Those of them charged past the included ones."
    projectedAdditionalTestMinutesCount: Int!
    "What the projected overage of both would come to, in euros."
    projectedAdditionalCost: Float!
  }

  """
  One annual contract in force, and the invoices its rate is read from: the
  term's annual bill plus whatever was sold on top of it since.

  Listed so the yearly figure can be audited contract by contract, including
  the contracts that contributed nothing, which the total alone would hide.
  """
  type StaffYearlyContract {
    "The team's slug, which names its pages."
    slug: String!
    "The team's display name, when it has one."
    name: String
    "The Stripe customer the contract is billed on."
    stripeCustomerId: String!
    """
    The invoices below added up, in euros. Null when the team is billed yearly
    but no invoice of its contract could be found, an anomaly worth seeing
    rather than hiding.
    """
    amount: Float
    """
    What the contract is worth per month, in euros: each invoice over the
    calendar months it covers, so a year's term is its total over twelve.
    """
    monthlyRevenue: Float!
    "The invoices the contract is worth, newest first."
    invoices: [StaffContractInvoice!]!
    """
    True when any invoice found is still awaiting payment. The unpaid
    renewal beside a settled upsell is exactly the one worth watching.
    Counted all the same: a contract invoice raised is money on its way.
    """
    awaitingPayment: Boolean!
    """
    What the team's running term has consumed, and where it lands. Null when
    no yearly subscription of the team's can be read for it: one no longer
    billed, one on a plan nothing is metered against, or a contract invoiced
    by hand with no subscription behind it.
    """
    usage: StaffContractUsage
  }

  """
  Where the running month is heading, once everything it has not billed yet is
  counted.

  The month itself reports what was invoiced, which is why it reads low all
  month and only catches up on its last cycle. These are the same three
  figures, each carried to the end of the month rather than stopped at today.
  """
  type StaffRevenueProjection {
    "The four below, added up."
    revenue: Float!
    "Invoiced so far, plus the bills the cycles have not raised yet."
    monthlyPlans: Float!
    "A whole month of the contracts, not the share of it that has gone by."
    yearlyPlans: Float!
    "The overage the renewals invoiced so far: nothing of it is projected."
    annualOverage: Float!
    "A whole month of Marketplace, on the same basis."
    githubPlans: Float!
    """
    The part of \`monthlyPlans\` no invoice exists for: what the subscriptions
    still to be billed have run up so far, which is a floor rather than a
    forecast: their usage keeps accruing until the cycle closes.
    """
    estimated: Float!
  }

  "What Argos invoiced, and the annual contracts behind the yearly rate."
  type StaffRevenue {
    "The window, oldest first and the running month last."
    months: [StaffRevenueMonth!]!
    "The contracts behind every month's \`yearlyPlans\`, largest first."
    yearlyContracts: [StaffYearlyContract!]!
    "Where the running month is heading, beside what it has billed."
    projection: StaffRevenueProjection!
    """
    Euros per dollar where no rate Stripe settled can be read: the one fixed
    rate the figures can rest on, named so the page can say so.
    """
    fixedEurPerUsd: Float!
  }

  type StaffTeamConnection implements Connection {
    pageInfo: PageInfo!
    edges: [Team!]!
  }

  extend type Query {
    """
    The teams behind one month of \`staffRevenue\`'s monthly plans, largest
    first (staff only).

    Read a month at a time rather than beside the figures: a line carries the
    usage its team got through, and pricing a year of that to draw one month
    is the difference between reading a handful of rows and walking every
    screenshot the year produced.

    They sum to that month's \`monthlyPlans\`, except on the running month,
    which also carries the bills its cycles have not raised yet (marked by
    \`estimatedAt\`, and in no figure the month reports).
    """
    staffRevenueMonthTeams(
      "Any instant of the month; the month it falls in is what is read."
      month: DateTime!
    ): [StaffRevenueMonthTeam!]!

    """
    List all teams (staff only).

    Ordering, search and the filters are applied here rather than on the client:
    the directory is unbounded, and every row it returns costs a billing lookup.
    """
    staffTeams(
      after: Int! = 0
      first: Int! = 100
      """
      Matches a team's name or slug, case-insensitively, or its exact Stripe
      customer or subscription ID. A search containing \`@\` also matches the
      email addresses of the team's members.
      """
      search: String
      """
      Keeps only teams on a plan of that name, granted plans included. Teams with
      no plan are dropped.
      """
      planName: String
      "Keeps only teams on a forced plan, whichever it is."
      forcedPlanOnly: Boolean! = false
      "Keeps only teams billed on that interval. Teams with no plan are dropped."
      interval: PlanInterval
      """
      Keeps only teams in that subscription state. Teams with no subscription at
      all are dropped, having no state to match.
      """
      status: AccountSubscriptionStatus
      orderBy: StaffTeamOrderBy! = NAME_ASC
    ): StaffTeamConnection!
    """
    The plans teams are on, forced or subscribed to, one per name and in
    alphabetical order (staff only). What \`staffTeams\` can be narrowed to.
    """
    staffTeamPlans: [Plan!]!
    """
    Every plan, in alphabetical order (staff only). Several can share a name.
    What a team can be forced onto.
    """
    staffPlans: [Plan!]!
    "List teams created within the last \`days\` days, newest first (staff only)"
    staffTrialPipeline(days: Int! = 30): [Team!]!
    """
    The paid subscriptions canceled within the last \`days\` days, the latest
    one per team, plus the teams written to over the window that came back
    (staff only).
    """
    staffCancellations(days: Int! = 90): [StaffCancellation!]!
    """
    The users who signed up within the last \`days\` days, by the channel
    their first and last touches came through and by what they answered on
    the welcome page, with how many went on to try and pay for Argos (staff
    only).
    """
    staffAcquisition(days: Int! = 90): StaffAcquisition!
    """
    The test results each account ran from \`from\` to \`to\`, UTC days with
    \`to\` excluded, most first (staff only). Counted since the Test insights
    beta started.
    """
    staffTestUsage(from: Date!, to: Date!): [StaffTestUsage!]!
    """
    The teams on an Enterprise plan, and the Pro teams the Billing page offers
    one to, for staff to follow and email by hand (staff only).
    """
    staffEnterprise: StaffEnterprise!
    """
    What Argos invoiced over the last \`months\` calendar months, oldest first
    and the running one last, with the annual contracts the yearly rate is
    made of (staff only).

    Read from the \`stripe_invoices\` mirror, which the Stripe webhooks keep
    current and a reconciliation sweep backs up. A window the mirror was
    never backfilled for is refused rather than reported as zeros. The staff
    revenue page is the only consumer today.
    """
    staffRevenue(months: Int!): StaffRevenue!
  }

  extend type Mutation {
    "Record or clear that a staff member reached out to a team (staff only)"
    setTeamStaffContact(input: SetTeamStaffContactInput!): Team!
    """
    Record or clear that a staff member reached out to a team about its
    cancellation (staff only)
    """
    setStaffCancellationContact(
      input: SetStaffCancellationContactInput!
    ): StaffCancellation!
    """
    Record or clear that a staff member emailed a team the Enterprise offer
    (staff only)
    """
    setStaffEnterpriseOfferContact(
      input: SetStaffEnterpriseOfferContactInput!
    ): StaffEnterpriseOffer!
    """
    Record or clear that a staff member emailed a team on a yearly Enterprise
    contract about its renewal, during the running term (staff only)
    """
    setStaffEnterpriseRenewalContact(
      input: SetStaffEnterpriseRenewalContactInput!
    ): StaffEnterpriseContract!
    """
    Put a team that holds no subscription back on a trial of the Pro plan, in
    the name of one of its owners (staff only). Like any trial, it is canceled
    at the end unless a payment method was added.
    """
    startStaffTrial(input: StartStaffTrialInput!): Team!
    "Push back the end of a team's running trial (staff only)."
    extendStaffTrial(input: ExtendStaffTrialInput!): Team!
    """
    Force a team onto a plan it is not billed for, or remove that plan (staff
    only). A team with a paid subscription is refused, and a trial without a
    payment method is canceled.
    """
    setStaffTeamForcedPlan(input: SetStaffTeamForcedPlanInput!): Team!
  }
`;

export const resolvers: IResolvers = {
  Team: {
    staff: (account, _args, ctx) => {
      // The only guard on staff data: `TeamStaffInfo` resolves against the
      // account, so returning null here withholds every field under it.
      // `teamId` is checked too, so the fields below never have to.
      if (!ctx.auth?.user.staff || !account.teamId) {
        return null;
      }
      return account;
    },
  },
  TeamStaffInfo: {
    projectsCount: activationField("projectsCount"),
    buildsCount: activationField("buildsCount"),
    screenshotsCount: activationField("screenshotsCount"),
    firstComparisonAt: activationField("firstComparisonAt"),
    owners: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");
      return ctx.loaders.TeamOwnersByTeamId.load(account.teamId);
    },
    members: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");
      const members = await ctx.loaders.TeamMembersByTeamId.load(
        account.teamId,
      );
      return members.toSorted(
        (left, right) =>
          LEVEL_ORDER[left.userLevel] - LEVEL_ORDER[right.userLevel] ||
          new Date(left.createdAt).getTime() -
            new Date(right.createdAt).getTime() ||
          Number(left.id) - Number(right.id),
      );
    },
    contact: async (account, _args, ctx) => {
      invariant(account.teamId, "not a team account");
      return ctx.loaders.TrialOutreachByTeamId.load(account.teamId);
    },
    plan: async (account, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        account.id,
      );
      return billing.plan;
    },
    flatPrice: async (account, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        account.id,
      );
      return billing.flatPrice;
    },
    addOns: async (account, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        account.id,
      );
      return billing.addOns.map((key) => ADD_ONS[key]);
    },
    includedScreenshots: async (account, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        account.id,
      );
      return billing.includedScreenshots;
    },
    includedTestMinutes: async (account, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        account.id,
      );
      return billing.includedTestMinutes;
    },
    // Resolves to the account rather than to the usage itself: the Storybook
    // mix below costs a scan of the account's whole history, so it is left to
    // its own resolver and only runs when a document actually selects it.
    periodUsage: async (account, _args, ctx) => {
      const { periodUsage: usage } =
        await ctx.loaders.AccountBillingByAccountId.load(account.id);
      return usage ? account : null;
    },
    trialEndsAt: async (account) => {
      const subscription = await account
        .$getSubscriptionManager()
        .getActiveSubscription();
      return getRunningTrialEnd(subscription);
    },
  },
  TeamStaffMember: {
    ...teamMemberResolvers,
    joinedAt: (teamUser) => new Date(teamUser.createdAt),
    lastSeenAt: (teamUser, _args, ctx) =>
      ctx.loaders.UserLastSeenAtByUserId.load(teamUser.userId),
  },
  TeamStaffPeriodUsage: {
    currentPeriodScreenshotsCount: async (account, _args, ctx) => {
      const { periodUsage: usage } =
        await ctx.loaders.AccountBillingByAccountId.load(account.id);
      invariant(usage, "period usage resolved for a team that has none");
      return usage.currentPeriodScreenshotsCount;
    },
    billingPeriods: async (account, _args, ctx) => {
      const { periodUsage: usage } =
        await ctx.loaders.AccountBillingByAccountId.load(account.id);
      invariant(usage, "period usage resolved for a team that has none");
      return usage.billingPeriods.map((period) => ({
        from: period.from,
        to: period.to,
        endsAt: period.endsAt,
        closed: period.closed,
        screenshotsCount: period.screenshotsCount,
        testMinutesCount: period.testMinutesCount,
        additionalUsageCost: period.additionalUsageCost,
        projectedAdditionalUsageCost: period.projectedAdditionalUsageCost,
        invoicedAmount: getInvoicedAmount(period),
      }));
    },
    storybookRatio: async (account, _args, ctx) => {
      const totals = await ctx.loaders.AccountStorybookTotalsByAccountId.load(
        account.id,
      );
      return totals.ratio;
    },
    storybookScreenshotsCount: async (account, _args, ctx) => {
      const totals = await ctx.loaders.AccountStorybookTotalsByAccountId.load(
        account.id,
      );
      return totals.count;
    },
  },
  StaffEnterpriseOffer: {
    team: async (subscription, _args, ctx) => {
      const account = await ctx.loaders.Account.load(subscription.accountId);
      invariant(account, "subscription account not found");
      return account;
    },
    currency: (subscription) =>
      subscription.currency === "eur" ? ICurrency.Eur : ICurrency.Usd,
    currentPeriodAmount: async (subscription, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        subscription.accountId,
      );
      return getPeriodAmount(billing, "current");
    },
    previousPeriodAmount: async (subscription, _args, ctx) => {
      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        subscription.accountId,
      );
      return getPeriodAmount(billing, "previous");
    },
    staffContactedAt: async (subscription, _args, ctx) => {
      const offer = await ctx.loaders.EnterpriseOfferBySubscriptionId.load(
        subscription.id,
      );
      return offer ? new Date(offer.createdAt) : null;
    },
  },
  StaffEnterprise: {
    contracts: (enterprise) => enterprise.contracts,
    candidates: (enterprise, _args, ctx) => {
      // Each team was priced to be listed: the amounts read that same billing
      // instead of pricing the team a second time.
      for (const { subscription, billing } of enterprise.candidates) {
        ctx.loaders.AccountBillingByAccountId.prime(
          subscription.accountId,
          billing,
        );
      }
      return enterprise.candidates.map(({ subscription }) => subscription);
    },
  },
  StaffEnterpriseTrial: {
    id: ({ account }) => account.id,
    team: ({ account }) => account,
    includedScreenshots: ({ plan }) => plan.includedScreenshots,
  },
  StaffEnterpriseContract: {
    id: ({ subscription }) => subscription.id,
    team: async ({ subscription }, _args, ctx) => {
      const account = await ctx.loaders.Account.load(subscription.accountId);
      invariant(account, "subscription account not found");
      return account;
    },
    plan: ({ billing }) => {
      invariant(billing.plan, "an Enterprise contract is on a plan");
      return billing.plan;
    },
    currency: ({ subscription }) =>
      subscription.currency === "eur" ? ICurrency.Eur : ICurrency.Usd,
    amount: ({ subscription }) => subscription.flatPrice,
    includedScreenshots: ({ billing }) => billing.includedScreenshots,
    periodStart: ({ billing }) => getRunningPeriod(billing)?.from ?? null,
    periodEnd: ({ billing }) => getRunningPeriod(billing)?.endsAt ?? null,
    endDate: ({ subscription }) =>
      subscription.endDate ? new Date(subscription.endDate) : null,
    periodScreenshots: ({ billing }) =>
      billing.periodUsage?.currentPeriodScreenshotsCount ?? null,
    previousPeriodAmount: ({ billing }) => getPeriodAmount(billing, "previous"),
    renewalEmailedAt: async ({ subscription, billing }, _args, ctx) => {
      const email = await ctx.loaders.LastRenewalEmailBySubscriptionId.load(
        subscription.id,
      );
      if (!email) {
        return null;
      }
      // An email about the previous term's renewal is not one about this one.
      const periodStart = getRunningPeriod(billing)?.from;
      const emailedAt = new Date(email.createdAt);
      return periodStart && emailedAt < periodStart ? null : emailedAt;
    },
  },
  StaffCancellation: {
    staffContactedAt: async (subscription, _args, ctx) => {
      const followUp =
        await ctx.loaders.CancellationOutreachBySubscriptionId.load(
          subscription.id,
        );
      return followUp ? new Date(followUp.createdAt) : null;
    },
    team: async (subscription, _args, ctx) => {
      const account = await ctx.loaders.Account.load(subscription.accountId);
      invariant(account, "subscription account not found");
      return account;
    },
    plan: async (subscription, _args, ctx) => {
      // `subscriptions.planId` is an integer column, which pg hands back as a
      // number, where the loader keys plans by their bigint id, a string.
      const plan = await ctx.loaders.Plan.load(String(subscription.planId));
      invariant(plan, "subscription plan not found");
      return plan;
    },
    monthlyRevenue: async (subscription, _args, ctx) => {
      const revenue = await ctx.loaders.SubscriptionRevenue.load(subscription);
      return revenue.monthly;
    },
    lifetimeRevenue: async (subscription, _args, ctx) => {
      const revenue = await ctx.loaders.SubscriptionRevenue.load(subscription);
      return revenue.lifetime;
    },
    unpaidBill: async (subscription, _args, ctx) => {
      const revenue = await ctx.loaders.SubscriptionRevenue.load(subscription);
      return revenue.unpaidBill;
    },
  },
  TeamStaffContact: {
    date: (contact) => new Date(contact.createdAt),
    user: async (contact, _args, ctx) => {
      if (!contact.userId) {
        return null;
      }
      const account = await ctx.loaders.AccountFromRelation.load({
        userId: contact.userId,
      });
      invariant(account, "user account not found");
      return account;
    },
  },
  Query: {
    staffTeams: async (_root, args, ctx) => {
      assertStaff(ctx);

      const { after, orderBy, planName, interval, status } = args;
      const first = Math.min(args.first, MAX_STAFF_TEAMS_PAGE_SIZE);

      if (first < 1 || after < 0) {
        throw badUserInput(
          "`first` must be positive and `after` non-negative.",
        );
      }

      const query = Account.query()
        .whereNotNull("teamId")
        .whereNull("userId")
        .modify((builder) => {
          const search = args.search?.trim();
          if (search) {
            // Escaped so a slug containing `%` or `_` matches itself rather
            // than acting as a wildcard.
            const pattern = `%${search.replaceAll(/[\\%_]/g, "\\$&")}%`;
            builder.where((where) => {
              where
                .whereRaw(`name ilike ? escape '\\'`, [pattern])
                .orWhereRaw(`slug ilike ? escape '\\'`, [pattern])
                // Stripe ids are pasted whole from the dashboard: a fragment
                // of one would match unrelated teams.
                .orWhere("stripeCustomerId", search)
                .orWhereIn(
                  "accounts.id",
                  Subscription.query()
                    .select("accountId")
                    .where("stripeSubscriptionId", search)
                    // The account keeps one customer, but a team can be
                    // billed on another (a trial extended by another member
                    // bills theirs): the mirrored invoices tie each customer
                    // to the subscriptions it paid for.
                    .orWhereIn(
                      "stripeSubscriptionId",
                      StripeInvoice.query()
                        .select("stripeSubscriptionId")
                        .where("stripeCustomerId", search),
                    ),
                );
              // Members only answer a search that looks like an email, or a
              // name search would also list every team with a member whose
              // address contains it.
              if (search.includes("@")) {
                where.orWhereExists(
                  TeamUser.query()
                    .join("users", "users.id", "team_users.userId")
                    .whereColumn("team_users.teamId", "accounts.teamId")
                    .where((emails) => {
                      emails
                        .whereRaw(`users.email ilike ? escape '\\'`, [pattern])
                        .orWhereExists(
                          UserEmail.query()
                            .whereColumn("user_emails.userId", "users.id")
                            .whereRaw(`user_emails.email ilike ? escape '\\'`, [
                              pattern,
                            ]),
                        );
                    }),
                );
              }
            });
          }
          if (args.forcedPlanOnly) {
            builder.whereNotNull("accounts.forcedPlanId");
          }
          // Only spares pricing the teams that cannot be on the plan: which
          // plan a team is on is still decided by its billing, below.
          if (planName) {
            const planIds = Plan.query().select("id").where("name", planName);
            builder.where((where) => {
              where
                .whereIn("accounts.forcedPlanId", planIds.clone())
                .orWhereIn(
                  "accounts.id",
                  Subscription.query()
                    .select("accountId")
                    .whereIn("planId", planIds.clone())
                    .whereIn("status", RUNNING_SUBSCRIPTION_STATUSES),
                );
            });
          }
        });

      const dbOrdering = DB_ORDERINGS[orderBy];

      // Ordering by an amount, or narrowing to a plan, an interval or a
      // subscription state, cannot be decided from a column: each one is
      // derived, so every candidate has to be resolved rather than just the
      // page. The orderings the database can apply on its own take the cheap
      // path below, where only the page it returns is ever resolved.
      if (!dbOrdering || planName || interval || status) {
        // Ordered here too when the database can: the filters below preserve
        // the order they are given, so a column ordering under a filter stays
        // the ordering that was asked for.
        const accounts = await query.clone().modify((builder) => {
          if (dbOrdering) {
            builder.orderByRaw(dbOrdering);
          }
        });

        // Only what the request actually needs: a state filter costs a
        // subscription lookup, a plan or interval filter and the amount
        // orderings cost a pricing pass, and neither pays for the other.
        const needsBilling =
          Boolean(planName) ||
          Boolean(interval) ||
          Boolean(AMOUNT_ORDERINGS[orderBy]);
        const [billings, statuses] = await Promise.all([
          needsBilling
            ? getAccountBillings(accounts)
            : new Map<string, AccountBilling>(),
          status
            ? Account.getSubscriptionStatuses(accounts)
            : new Map<string, AccountSubscriptionStatus | null>(),
        ]);

        const ordered = filterAndOrderAccounts({
          accounts,
          billings,
          statuses,
          orderBy,
          planName: planName ?? null,
          interval: interval ?? null,
          status: status ?? null,
        });
        const results = ordered.slice(after, after + first);

        // The rows read the billing they were narrowed or ordered on, instead
        // of pricing the page a second time.
        for (const { id } of results) {
          const billing = billings.get(id);
          if (billing) {
            ctx.loaders.AccountBillingByAccountId.prime(id, billing);
          }
        }

        return paginateResult({
          result: { total: ordered.length, results },
          after,
          first,
        });
      }

      const [total, results] = await Promise.all([
        query.clone().resultSize(),
        query.clone().orderByRaw(dbOrdering).limit(first).offset(after),
      ]);

      return paginateResult({ result: { total, results }, after, first });
    },
    staffTeamPlans: async (_root, _args, ctx) => {
      assertStaff(ctx);

      const plans = await Plan.query()
        .distinctOn("name")
        .whereIn(
          "id",
          Account.query().select("forcedPlanId").whereNotNull("teamId"),
        )
        .orWhereIn(
          "id",
          Subscription.query()
            .select("planId")
            .whereIn("status", RUNNING_SUBSCRIPTION_STATUSES),
        );
      return sortPlans(plans);
    },
    staffPlans: async (_root, _args, ctx) => {
      assertStaff(ctx);
      return sortPlans(await Plan.query());
    },
    staffRevenueMonthTeams: async (_root, args, ctx) => {
      assertStaff(ctx);

      try {
        return await getStaffRevenueMonthTeams(args.month);
      } catch (error) {
        // Read by the same page as `staffRevenue`, and answered the same way:
        // a mirror not backfilled is an operator state, not a fault.
        if (error instanceof MirrorCoverageError) {
          throw notFound(error.message);
        }
        throw error;
      }
    },
    staffRevenue: async (_root, args, ctx) => {
      assertStaff(ctx);

      // Guarded here as well as in the service: this one answers a bad request
      // with a bad-request error rather than an invariant the client cannot
      // read.
      if (args.months < 1 || args.months > MAX_MONTHS) {
        throw badUserInput(`\`months\` must be between 1 and ${MAX_MONTHS}.`);
      }

      try {
        return await getStaffRevenue(args.months);
      } catch (error) {
        // A mirror not backfilled, or one the sweep stopped reconciling, is an
        // operator state the page is built to report — not a fault to page
        // the on-call over, which a bare error reaching Sentry would be.
        if (error instanceof MirrorCoverageError) {
          throw notFound(error.message);
        }
        throw error;
      }
    },
    staffTrialPipeline: async (_root, args, ctx) => {
      assertStaff(ctx);

      if (args.days < 1 || args.days > MAX_TRIAL_PIPELINE_DAYS) {
        throw badUserInput(
          `\`days\` must be between 1 and ${MAX_TRIAL_PIPELINE_DAYS}.`,
        );
      }

      // Newest first: the list is read as a feed of what just happened, not
      // as a directory. The id breaks ties so the order is total.
      return Account.query()
        .whereNotNull("teamId")
        .whereNull("userId")
        .whereRaw(`accounts."createdAt" >= now() - make_interval(days => ?)`, [
          args.days,
        ])
        .orderBy("createdAt", "desc")
        .orderBy("id", "desc");
    },
    staffCancellations: async (_root, args, ctx) => {
      assertStaff(ctx);

      if (args.days < 1 || args.days > MAX_CANCELLATIONS_DAYS) {
        throw badUserInput(
          `\`days\` must be between 1 and ${MAX_CANCELLATIONS_DAYS}.`,
        );
      }

      return getStaffCancellations(args.days);
    },
    staffAcquisition: async (_root, args, ctx) => {
      assertStaff(ctx);

      if (args.days < 1 || args.days > MAX_ACQUISITION_DAYS) {
        throw badUserInput(
          `\`days\` must be between 1 and ${MAX_ACQUISITION_DAYS}.`,
        );
      }

      return getStaffAcquisition(args.days);
    },
    staffTestUsage: async (_root, args, ctx) => {
      assertStaff(ctx);

      const days = diffInCalendarDays(args.to, args.from);
      if (days < 1 || days > MAX_TEST_USAGE_DAYS) {
        throw badUserInput(
          `\`to\` must be 1 to ${MAX_TEST_USAGE_DAYS} days after \`from\`.`,
        );
      }

      return getAccountTestResultUsage(args);
    },
    staffEnterprise: async (_root, _args, ctx) => {
      assertStaff(ctx);
      return getStaffEnterprise();
    },
  },
  Mutation: {
    setTeamStaffContact: async (_root, args, ctx) => {
      assertStaff(ctx);

      const teamAccount = await Account.query()
        .findById(args.input.teamAccountId)
        .throwIfNotFound();

      // The field is declared as `Team!`: handing back a personal account here
      // would resolve as `User` and break the response against the schema.
      if (!teamAccount.teamId) {
        throw badUserInput("Account is not a team.");
      }

      const action = {
        teamId: teamAccount.teamId,
        type: "trial" as const,
      };
      if (args.input.contacted) {
        await markTeamOutreach({ ...action, userId: ctx.auth.user.id });
      } else {
        await unmarkTeamOutreach(action);
      }

      ctx.loaders.TrialOutreachByTeamId.clear(teamAccount.teamId);

      return teamAccount;
    },
    setStaffCancellationContact: async (_root, args, ctx) => {
      assertStaff(ctx);

      const subscription = await Subscription.query()
        .findById(args.input.subscriptionId)
        .withGraphFetched("account")
        .throwIfNotFound();

      // The row resolves its `team` as `Team!`: a personal account there would
      // break the response against the schema.
      if (!subscription.account.teamId) {
        throw badUserInput("Subscription is not a team's.");
      }

      const action = {
        teamId: subscription.account.teamId,
        subscriptionId: subscription.id,
        type: "cancellation" as const,
      };
      if (args.input.contacted) {
        await markTeamOutreach({ ...action, userId: ctx.auth.user.id });
      } else {
        await unmarkTeamOutreach(action);
      }

      ctx.loaders.CancellationOutreachBySubscriptionId.clear(subscription.id);
      return subscription;
    },
    setStaffEnterpriseOfferContact: async (_root, args, ctx) => {
      assertStaff(ctx);

      const subscription = await Subscription.query()
        .findById(args.input.subscriptionId)
        .withGraphFetched("[account, plan]")
        .throwIfNotFound();

      if (!subscription.account.teamId) {
        throw badUserInput("Subscription is not a team's.");
      }
      // Clearing stays possible on any plan: the team may have moved since.
      if (args.input.contacted && !Plan.checkIsProPlan(subscription.plan)) {
        throw badUserInput("The Enterprise offer is made to Pro teams.");
      }

      const action = {
        teamId: subscription.account.teamId,
        subscriptionId: subscription.id,
        type: "enterprise_offer" as const,
      };
      if (args.input.contacted) {
        await markTeamOutreach({ ...action, userId: ctx.auth.user.id });
      } else {
        await unmarkTeamOutreach(action);
      }

      ctx.loaders.EnterpriseOfferBySubscriptionId.clear(subscription.id);
      return subscription;
    },
    setStaffEnterpriseRenewalContact: async (_root, args, ctx) => {
      assertStaff(ctx);

      const subscription = await Subscription.query()
        .findById(args.input.subscriptionId)
        .withGraphFetched("[account, plan]")
        .throwIfNotFound();

      if (!subscription.account.teamId) {
        throw badUserInput("Subscription is not a team's.");
      }
      if (
        !Plan.checkIsEnterprisePlan(subscription.plan) ||
        subscription.plan.interval !== "year"
      ) {
        throw badUserInput("Only a yearly Enterprise contract renews.");
      }

      const billing = await ctx.loaders.AccountBillingByAccountId.load(
        subscription.accountId,
      );
      const action = {
        teamId: subscription.account.teamId,
        subscriptionId: subscription.id,
        type: "enterprise_renewal" as const,
      };
      if (args.input.contacted) {
        await logTeamOutreach({ ...action, userId: ctx.auth.user.id });
      } else {
        // The emails about the previous terms' renewals stay on record.
        await unmarkTeamOutreach({
          ...action,
          since: getRunningPeriod(billing)?.from,
        });
      }

      ctx.loaders.LastRenewalEmailBySubscriptionId.clear(subscription.id);
      return { subscription, billing };
    },
    startStaffTrial: async (_root, args, ctx) => {
      assertStaff(ctx);

      const { teamAccountId, days } = args.input;
      assertStaffTrialDays({ from: new Date(), days });
      const teamAccount = await getStaffTeamAccount(teamAccountId);

      // The rule checkout applies, so the menu that offers this and the guard
      // that honors it agree.
      const status = await teamAccount
        .$getSubscriptionManager()
        .getSubscriptionStatus();
      if (checkHasSubscriptionStatus(status)) {
        throw badUserInput("This team already has a subscription.");
      }

      const subscriber = await getStaffTrialSubscriber(teamAccount);
      if (!subscriber) {
        throw badUserInput("This team has no owner to start the trial for.");
      }
      invariant(subscriber.userId, "subscriber is not a user account");

      // The team's own customer when it has one, so the trial lands beside its
      // previous invoices rather than on the owner's personal customer.
      const stripeCustomerId =
        teamAccount.stripeCustomerId ??
        (await getCustomerIdFromUserAccount(subscriber));
      if (!stripeCustomerId) {
        throw badUserInput(
          "This team has no Stripe customer, and its owner has no email to create one.",
        );
      }
      if (!teamAccount.stripeCustomerId) {
        await teamAccount.$query().patch({ stripeCustomerId });
      }

      await createStripeTrialSubscription({
        teamAccount,
        subscriberId: subscriber.userId,
        stripeCustomerId,
        days,
      });

      await notifyStaffPlanChange({
        teamAccount,
        staffEmail: ctx.auth.user.email,
        action: `Trial of ${days} days started`,
      });

      return teamAccount.$query();
    },
    extendStaffTrial: async (_root, args, ctx) => {
      assertStaff(ctx);

      const { teamAccountId, days } = args.input;
      const teamAccount = await getStaffTeamAccount(teamAccountId);
      const subscription = await teamAccount
        .$getSubscriptionManager()
        .getActiveSubscription();
      const trialEnd = getRunningTrialEnd(subscription);

      if (!subscription || !trialEnd) {
        throw badUserInput("This team is not on a trial.");
      }
      invariant(
        subscription.stripeSubscriptionId,
        "a trial is a Stripe subscription",
      );
      assertStaffTrialDays({ from: trialEnd, days });

      await extendStripeTrial({
        stripeSubscriptionId: subscription.stripeSubscriptionId,
        days,
      });

      await notifyStaffPlanChange({
        teamAccount,
        staffEmail: ctx.auth.user.email,
        action: `Trial extended by ${days} days`,
      });

      return teamAccount.$query();
    },
    setStaffTeamForcedPlan: async (_root, args, ctx) => {
      assertStaff(ctx);

      const { teamAccountId, planId } = args.input;
      const teamAccount = await getStaffTeamAccount(teamAccountId);
      const plan = planId
        ? await forcePlan(teamAccount, planId)
        : await removeForcedPlan(teamAccount);

      await notifyStaffPlanChange({
        teamAccount,
        staffEmail: ctx.auth.user.email,
        action: `${plan.displayName} plan ${planId ? "forced" : "removed"}`,
      });

      return teamAccount.$query();
    },
  },
};
