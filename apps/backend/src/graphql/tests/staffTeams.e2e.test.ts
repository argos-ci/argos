import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { Team } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { createApolloServerApp } from "./util";

const StaffTeamsQuery = `
  query StaffTeams(
    $after: Int!
    $first: Int!
    $search: String
    $planName: String
    $forcedPlanOnly: Boolean
    $interval: PlanInterval
    $status: AccountSubscriptionStatus
    $orderBy: StaffTeamOrderBy!
  ) {
    staffTeams(
      after: $after
      first: $first
      search: $search
      planName: $planName
      forcedPlanOnly: $forcedPlanOnly
      interval: $interval
      status: $status
      orderBy: $orderBy
    ) {
      pageInfo {
        totalCount
        hasNextPage
      }
      edges {
        id
        slug
      }
    }
  }
`;

async function createViewer(options: { staff: boolean }) {
  const userAccount = await factory.UserAccount.create();
  await userAccount.$fetchGraph("user");
  invariant(userAccount.user, "user not fetched");
  await userAccount.user.$query().patch({ staff: options.staff });
  await userAccount.$fetchGraph("user");

  return { userAccount, user: userAccount.user };
}

type Viewer = Awaited<ReturnType<typeof createViewer>>;

async function queryTeams(
  auth: Viewer,
  variables: {
    after?: number;
    first?: number;
    search?: string | null;
    planName?: string | null;
    forcedPlanOnly?: boolean;
    interval?: "month" | "year" | null;
    status?: string | null;
    orderBy?: string;
  },
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    {
      user: auth.user,
      account: auth.userAccount,
    },
  );

  return request(app)
    .post("/graphql")
    .send({
      query: StaffTeamsQuery,
      variables: {
        after: 0,
        first: 100,
        search: null,
        planName: null,
        interval: null,
        status: null,
        orderBy: "NAME_ASC",
        ...variables,
      },
    });
}

/**
 * The slugs the directory returned, in order. The factories pull whole chains
 * behind them, so tests search on their own prefix rather than trusting that
 * the directory holds only what they created.
 */
function getSlugs(res: request.Response): string[] {
  invariant(!res.body.errors, JSON.stringify(res.body.errors));
  return res.body.data.staffTeams.edges.map(
    (team: { slug: string }) => team.slug,
  );
}

describe("GraphQL staffTeams", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("is forbidden to non-staff users", async () => {
    const viewer = await createViewer({ staff: false });
    await factory.TeamAccount.create();

    const res = await queryTeams(viewer, {});

    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
  });

  it("paginates and reports the total beyond the page", async () => {
    const viewer = await createViewer({ staff: true });
    // Named explicitly: the directory orders on the name it displays, and the
    // factory would otherwise generate three unrelated ones.
    for (const index of [1, 2, 3]) {
      await factory.TeamAccount.create({
        slug: `page-team-${index}`,
        name: `Page Team ${index}`,
      });
    }

    const first = await queryTeams(viewer, {
      search: "page-team",
      first: 2,
    });

    expect(getSlugs(first)).toEqual(["page-team-1", "page-team-2"]);
    expect(first.body.data.staffTeams.pageInfo).toMatchObject({
      totalCount: 3,
      hasNextPage: true,
    });

    const second = await queryTeams(viewer, {
      search: "page-team",
      first: 2,
      after: 2,
    });

    expect(getSlugs(second)).toEqual(["page-team-3"]);
    expect(second.body.data.staffTeams.pageInfo.hasNextPage).toBe(false);
  });

  it("matches a search on the name as well as the slug", async () => {
    const viewer = await createViewer({ staff: true });
    await factory.TeamAccount.create({
      slug: "search-by-slug",
      name: "Nothing alike",
    });
    await factory.TeamAccount.create({
      slug: "unrelated-slug",
      name: "Search By Name",
    });

    const bySlug = await queryTeams(viewer, { search: "search-by-slug" });
    expect(getSlugs(bySlug)).toEqual(["search-by-slug"]);

    // Case-insensitive, and reaching the name means a team can be found by what
    // the directory displays rather than by what its URL happens to be.
    const byName = await queryTeams(viewer, { search: "search by name" });
    expect(getSlugs(byName)).toEqual(["unrelated-slug"]);
  });

  it("treats wildcards in a search as the characters they are", async () => {
    const viewer = await createViewer({ staff: true });
    await factory.TeamAccount.create({ slug: "wild-100-percent" });
    await factory.TeamAccount.create({ slug: "wild-fifty" });

    // Unescaped, `%` would match both — and every other team besides.
    const res = await queryTeams(viewer, { search: "wild-100%" });

    expect(getSlugs(res)).toEqual([]);
  });

  it("finds a team from its Stripe customer or subscription", async () => {
    const viewer = await createViewer({ staff: true });
    await factory.TeamAccount.create({
      slug: "stripe-customer",
      stripeCustomerId: "cus_search",
    });
    // Keeps the owner's customer while its subscription bills another one, as
    // after a trial extended by another member.
    const subscribed = await factory.TeamAccount.create({
      slug: "stripe-subscription",
      stripeCustomerId: "cus_owner",
    });
    const subscriber = await factory.User.create();
    await factory.Subscription.create({
      accountId: subscribed.id,
      provider: "stripe",
      stripeSubscriptionId: "sub_search",
      subscriberId: subscriber.id,
      status: "canceled",
    });
    await factory.StripeInvoice.create({
      stripeCustomerId: "cus_member",
      stripeSubscriptionId: "sub_search",
    });

    const byCustomer = await queryTeams(viewer, { search: "cus_search" });
    expect(getSlugs(byCustomer)).toEqual(["stripe-customer"]);

    const byBilledCustomer = await queryTeams(viewer, { search: "cus_member" });
    expect(getSlugs(byBilledCustomer)).toEqual(["stripe-subscription"]);

    // A canceled subscription still leads to its team.
    const bySubscription = await queryTeams(viewer, { search: "sub_search" });
    expect(getSlugs(bySubscription)).toEqual(["stripe-subscription"]);

    const byFragment = await queryTeams(viewer, { search: "cus_sea" });
    expect(getSlugs(byFragment)).toEqual([]);
  });

  it("finds the teams of a member from any of their emails", async () => {
    const viewer = await createViewer({ staff: true });
    const owned = await factory.TeamAccount.create({ slug: "email-owned" });
    const joined = await factory.TeamAccount.create({ slug: "email-joined" });
    await factory.TeamAccount.create({ slug: "email-unrelated" });
    invariant(owned.teamId && joined.teamId, "team accounts have a team");

    const owner = await factory.User.create({ email: "jane@email-search.io" });
    await factory.TeamUser.create({ userId: owner.id, teamId: owned.teamId });
    const member = await factory.User.create();
    await factory.UserEmail.create({
      userId: member.id,
      email: "billing@email-search.io",
    });
    await factory.TeamUser.create({
      userId: member.id,
      teamId: joined.teamId,
      userLevel: "member",
    });

    const byPrimary = await queryTeams(viewer, {
      search: "Jane@email-search.io",
    });
    expect(getSlugs(byPrimary)).toEqual(["email-owned"]);

    const bySecondary = await queryTeams(viewer, {
      search: "billing@email-search.io",
    });
    expect(getSlugs(bySecondary)).toEqual(["email-joined"]);

    const byDomain = await queryTeams(viewer, { search: "@email-search.io" });
    expect(getSlugs(byDomain).sort()).toEqual(["email-joined", "email-owned"]);

    const withoutAt = await queryTeams(viewer, { search: "email-search.io" });
    expect(getSlugs(withoutAt)).toEqual([]);
  });

  it("orders by creation date", async () => {
    const viewer = await createViewer({ staff: true });
    await factory.TeamAccount.create({
      slug: "order-old",
      createdAt: addDays(new Date(), -30).toISOString(),
    });
    await factory.TeamAccount.create({
      slug: "order-new",
      createdAt: addDays(new Date(), -1).toISOString(),
    });

    const res = await queryTeams(viewer, {
      search: "order-",
      orderBy: "CREATED_DESC",
    });

    expect(getSlugs(res)).toEqual(["order-new", "order-old"]);
  });

  describe("with plans of both intervals", () => {
    let viewer: Viewer;

    beforeEach(async () => {
      viewer = await createViewer({ staff: true });

      const [monthlyPlan, yearlyPlan] = await Promise.all([
        factory.Plan.create({ usageBased: true, interval: "month" }),
        factory.Plan.create({ usageBased: true, interval: "year" }),
      ]);

      // Created oldest first, so a creation ordering and a name ordering
      // disagree — which is what makes the ordering assertions meaningful.
      const teams = [
        { slug: "interval-zulu", plan: monthlyPlan, days: -30 },
        { slug: "interval-alpha", plan: yearlyPlan, days: -20 },
        { slug: "interval-mike", plan: monthlyPlan, days: -10 },
      ];

      for (const team of teams) {
        const account = await factory.TeamAccount.create({
          slug: team.slug,
          createdAt: addDays(new Date(), team.days).toISOString(),
        });
        const subscriber = await factory.User.create();
        await factory.Subscription.create({
          accountId: account.id,
          planId: team.plan.id,
          subscriberId: subscriber.id,
          status: "active",
          startDate: addDays(new Date(), team.days).toISOString(),
        });
      }
    });

    it("keeps only the teams billed on the requested interval", async () => {
      const res = await queryTeams(viewer, {
        search: "interval-",
        interval: "year",
      });

      expect(getSlugs(res)).toEqual(["interval-alpha"]);
      expect(res.body.data.staffTeams.pageInfo.totalCount).toBe(1);
    });

    it("keeps the requested ordering under an interval filter", async () => {
      // The filter and the column orderings are applied on two different code
      // paths. Filtering used to fall back to a name ordering, which silently
      // returned the right teams in the wrong order.
      const res = await queryTeams(viewer, {
        search: "interval-",
        interval: "month",
        orderBy: "CREATED_DESC",
      });

      expect(getSlugs(res)).toEqual(["interval-mike", "interval-zulu"]);
    });

    it("drops teams with no plan when an interval is requested", async () => {
      await factory.TeamAccount.create({ slug: "interval-unsubscribed" });

      const res = await queryTeams(viewer, {
        search: "interval-",
        interval: "month",
      });

      expect(getSlugs(res)).not.toContain("interval-unsubscribed");
    });
  });

  it("keeps only the teams on the requested plan, granted or subscribed", async () => {
    const viewer = await createViewer({ staff: true });
    const [granted, paid] = await Promise.all([
      factory.Plan.create({ name: "granted-plan" }),
      factory.Plan.create({ name: "paid-plan" }),
    ]);
    const createSubscribedTeam = async (
      slug: string,
      input: { status: "active" | "canceled"; forcedPlanId?: string },
    ) => {
      const { status, forcedPlanId = null } = input;
      const account = await factory.TeamAccount.create({ slug, forcedPlanId });
      const subscriber = await factory.User.create();
      await factory.Subscription.create({
        accountId: account.id,
        planId: paid.id,
        subscriberId: subscriber.id,
        status,
        startDate: addDays(new Date(), -5).toISOString(),
      });
    };
    await factory.TeamAccount.create({ slug: "plan-none" });
    await factory.TeamAccount.create({
      slug: "plan-granted",
      forcedPlanId: granted.id,
    });
    await createSubscribedTeam("plan-paid", { status: "active" });
    await createSubscribedTeam("plan-left", { status: "canceled" });
    // The granted plan wins over the subscription still running under it.
    await createSubscribedTeam("plan-both", {
      status: "active",
      forcedPlanId: granted.id,
    });

    const onGranted = await queryTeams(viewer, { planName: "granted-plan" });
    expect(getSlugs(onGranted).toSorted()).toEqual([
      "plan-both",
      "plan-granted",
    ]);

    const onForced = await queryTeams(viewer, { forcedPlanOnly: true });
    expect(getSlugs(onForced).toSorted()).toEqual([
      "plan-both",
      "plan-granted",
    ]);

    const onPaid = await queryTeams(viewer, { planName: "paid-plan" });
    expect(getSlugs(onPaid)).toEqual(["plan-paid"]);
    expect(onPaid.body.data.staffTeams.pageInfo.totalCount).toBe(1);
  });

  describe("filtering by subscription state", () => {
    let viewer: Viewer;

    beforeEach(async () => {
      viewer = await createViewer({ staff: true });

      const plan = await factory.Plan.create({ usageBased: true });
      const states = [
        { slug: "state-active", status: "active", trialEndDate: null },
        {
          slug: "state-trialing",
          status: "trialing",
          trialEndDate: addDays(new Date(), 10).toISOString(),
        },
      ] as const;

      for (const state of states) {
        const account = await factory.TeamAccount.create({ slug: state.slug });
        const subscriber = await factory.User.create();
        await factory.Subscription.create({
          accountId: account.id,
          planId: plan.id,
          subscriberId: subscriber.id,
          status: state.status,
          trialEndDate: state.trialEndDate,
          startDate: addDays(new Date(), -5).toISOString(),
        });
      }

      // No subscription at all, so no state to match either filter.
      await factory.TeamAccount.create({ slug: "state-none" });
    });

    it("keeps only the teams in the requested state", async () => {
      const res = await queryTeams(viewer, {
        search: "state-",
        status: "active",
      });

      expect(getSlugs(res)).toEqual(["state-active"]);
    });

    it("tells a trial apart from a paid subscription", async () => {
      const res = await queryTeams(viewer, {
        search: "state-",
        status: "trialing",
      });

      expect(getSlugs(res)).toEqual(["state-trialing"]);
    });

    it("returns every team when no state is requested", async () => {
      const res = await queryTeams(viewer, { search: "state-" });

      expect(getSlugs(res).toSorted()).toEqual([
        "state-active",
        "state-none",
        "state-trialing",
      ]);
    });
  });

  describe("ordering by what the last period came to", () => {
    let viewer: Viewer;

    beforeEach(async () => {
      viewer = await createViewer({ staff: true });
      const plan = await factory.Plan.create({
        usageBased: true,
        interval: "month",
      });
      // Running since 2021, so the periods reset on the 1st and the one
      // before the running period has closed and been invoiced.
      const startDate = new Date("2021-01-01").toISOString();
      const now = new Date();
      const boundary = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      );

      const teams = [
        { slug: "amount-plain", flatPrice: 120, samlPurchased: false },
        { slug: "amount-add-ons", flatPrice: 100, samlPurchased: true },
        {
          slug: "amount-invoiced",
          flatPrice: 100,
          samlPurchased: false,
          invoiced: 40_000,
        },
      ];

      for (const team of teams) {
        const account = await factory.TeamAccount.create({
          slug: team.slug,
          stripeCustomerId: `cus_${team.slug}`,
        });
        invariant(account.teamId, "a team account has a team");
        await Team.query()
          .findById(account.teamId)
          .patch({ samlPurchased: team.samlPurchased });
        const subscriber = await factory.User.create();
        await factory.Subscription.create({
          accountId: account.id,
          planId: plan.id,
          subscriberId: subscriber.id,
          provider: "stripe",
          stripeSubscriptionId: `sub_${team.slug}`,
          status: "active",
          createdAt: startDate,
          startDate,
          includedScreenshots: 1000,
          currency: "usd",
          flatPrice: team.flatPrice,
        });
        if (team.invoiced) {
          await factory.StripeInvoice.create({
            stripeCustomerId: `cus_${team.slug}`,
            stripeSubscriptionId: `sub_${team.slug}`,
            stripeCreatedAt: new Date(
              boundary.getTime() + 60_000,
            ).toISOString(),
            total: team.invoiced,
            totalExcludingTax: team.invoiced,
          });
        }
      }
    });

    it("reads the invoice when there is one, and the add-ons otherwise", async () => {
      // $400 invoiced, then $100 and $200 of SAML SSO, then $120. Ignoring the
      // invoice puts that team last at $100; ignoring the add-ons puts SAML
      // last.
      const res = await queryTeams(viewer, {
        search: "amount-",
        orderBy: "PREVIOUS_PERIOD_DESC",
      });

      expect(getSlugs(res)).toEqual([
        "amount-invoiced",
        "amount-add-ons",
        "amount-plain",
      ]);
    });
  });
});
