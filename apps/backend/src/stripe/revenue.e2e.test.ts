import { invariant } from "@argos/util/invariant";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StripeInvoiceLine } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { startOfUTCMonth } from "@/util/utc-month";

import {
  getBilledTeams,
  getStaffRevenue,
  getStaffRevenueMonthTeams,
  getTeamCustomers,
  toEuros,
} from "./revenue";

let sequence = 0;

/** One line of an invoice, in cents, as the mirror reads it from Stripe. */
type LineInput = {
  amount: number;
  /** How often its price bills; null for a one-off. */
  interval: "month" | "year" | null;
  usageType?: "licensed" | "metered";
  /** The stretch it covers; the day the invoice took effect when omitted. */
  from?: Date;
  to?: Date;
};

/** An invoice mirrored with its lines, the way a sweep writes it. */
async function createInvoice(input: {
  customer: string;
  /** When it took effect. */
  at: Date;
  lines: LineInput[];
  currency?: string;
  status?: string;
  billingReason?: string;
  /** Cents credited back by credit notes, ex-tax. */
  credited?: number;
  /** Euros per unit of `currency`, when Stripe settled it. */
  eurRate?: number;
}) {
  const lines: StripeInvoiceLine[] = input.lines.map((line) => ({
    amount: line.amount,
    periodStart: (line.from ?? input.at).toISOString(),
    periodEnd: (line.to ?? input.at).toISOString(),
    interval: line.interval,
    usageType: line.interval === null ? null : (line.usageType ?? "licensed"),
    flatFee: false,
    proration: false,
  }));
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  return factory.StripeInvoice.create({
    stripeCustomerId: input.customer,
    stripeCreatedAt: input.at.toISOString(),
    finalizedAt: input.at.toISOString(),
    status: input.status ?? "paid",
    billingReason: input.billingReason ?? "subscription_cycle",
    currency: input.currency ?? "eur",
    total,
    totalExcludingTax: total,
    creditedAmountExcludingTax: input.credited ?? 0,
    eurRate: input.eurRate ?? null,
    lines,
  });
}

/** A team on a Stripe subscription, as the revenue reader looks for it. */
async function createTeam(options: {
  interval: "month" | "year";
  status?: "active" | "past_due" | "trialing" | "canceled";
  endDate?: string;
  /** Set to grant the plan, which bills nothing. */
  granted?: boolean;
  /** Teams that never reached Stripe have no customer to match invoices on. */
  withCustomer?: boolean;
  stripeCustomerId?: string;
}) {
  sequence += 1;
  const plan = await factory.Plan.create({
    usageBased: true,
    interval: options.interval,
    includedScreenshots: 1000,
  });
  const account = await factory.TeamAccount.create({
    stripeCustomerId:
      options.withCustomer === false
        ? null
        : (options.stripeCustomerId ?? `cus_revenue_${sequence}`),
    forcedPlanId: options.granted ? plan.id : null,
  });
  const user = await factory.User.create();
  await factory.Subscription.create({
    accountId: account.id,
    planId: plan.id,
    currency: "usd",
    provider: "stripe",
    stripeSubscriptionId: `sub_revenue_${sequence}`,
    subscriberId: user.id,
    startDate: new Date("2021-01-01").toISOString(),
    endDate: options.endDate ?? null,
    status: options.status ?? "active",
    trialEndDate:
      options.status === "trialing"
        ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
        : null,
  });
  return account;
}

describe("getBilledTeams", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("returns a paying team with the interval it is billed on", async () => {
    const monthly = await createTeam({ interval: "month" });
    const yearly = await createTeam({ interval: "year" });

    const teams = await getBilledTeams();

    expect(teams).toHaveLength(2);
    expect(teams).toContainEqual(
      expect.objectContaining({ accountId: monthly.id, interval: "month" }),
    );
    expect(teams).toContainEqual(
      expect.objectContaining({ accountId: yearly.id, interval: "year" }),
    );
  });

  it("keeps a team whose invoice has not cleared", async () => {
    // The invoice was raised; whether it is paid is a collection question, and
    // the invoice is what this reads.
    const account = await createTeam({ interval: "month", status: "past_due" });

    const teams = await getBilledTeams();

    expect(teams.map((team) => team.accountId)).toEqual([account.id]);
  });

  it.each([
    ["a trial, which pays nothing", { status: "trialing" as const }],
    ["a canceled subscription", { status: "canceled" as const }],
    ["a granted plan, which bills nothing", { granted: true }],
    ["a team that never reached Stripe", { withCustomer: false }],
  ])("drops %s", async (_label, options) => {
    await createTeam({ interval: "month", ...options });

    await expect(getBilledTeams()).resolves.toEqual([]);
  });

  it("resolves one row per team when two subscriptions are active", async () => {
    // Two active subscriptions resolve the highest quota, the same one
    // `getAccountBillings` picks — so both sides price the same plan.
    const account = await createTeam({ interval: "month" });
    const richerPlan = await factory.Plan.create({
      usageBased: true,
      interval: "year",
      includedScreenshots: 1_000_000,
    });
    const user = await factory.User.create();
    await factory.Subscription.create({
      accountId: account.id,
      planId: richerPlan.id,
      currency: "usd",
      provider: "stripe",
      stripeSubscriptionId: "sub_revenue_richer",
      subscriberId: user.id,
      startDate: new Date("2021-01-01").toISOString(),
      status: "active",
    });

    const teams = await getBilledTeams();

    expect(teams).toHaveLength(1);
    expect(teams[0]?.interval).toBe("year");
  });
});

describe("getTeamCustomers", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("keeps a team whose subscription has ended, with its names", async () => {
    // Its invoices were still sent, and the month it was invoiced in has to
    // keep them — that departure is exactly what a comparison between two
    // months exists to show.
    const account = await createTeam({
      interval: "month",
      status: "canceled",
      endDate: new Date("2024-01-01").toISOString(),
      stripeCustomerId: "cus_churned",
    });

    await expect(getTeamCustomers()).resolves.toEqual(
      new Map([
        [
          "cus_churned",
          {
            accountId: account.id,
            slug: account.slug,
            name: account.name ?? null,
          },
        ],
      ]),
    );
  });

  it("leaves out a personal account", async () => {
    // Whatever a personal account was invoiced is not this page's subject.
    await factory.UserAccount.create({ stripeCustomerId: "cus_personal" });

    await expect(getTeamCustomers()).resolves.toEqual(new Map());
  });

  it("leaves out a team that never reached Stripe", async () => {
    await factory.TeamAccount.create({ stripeCustomerId: null });

    await expect(getTeamCustomers()).resolves.toEqual(new Map());
  });
});

describe("getStaffRevenue", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("refuses a window the mirror never covered", async () => {
    // Months nobody backfilled would report zeros that read as real figures.
    await expect(getStaffRevenue(2)).rejects.toThrow(/never swept deep enough/);

    // A sweep exists but is too shallow for the window asked.
    await factory.StripeInvoiceSync.create({
      sinceDate: new Date().toISOString(),
    });
    await expect(getStaffRevenue(2)).rejects.toThrow(/never swept deep enough/);
  });

  it("refuses figures from a mirror nothing reconciles any more", async () => {
    // Deep enough, but the sweep stopped running: what it holds has drifted
    // from Stripe by however long it has been silent.
    await factory.StripeInvoiceSync.create({
      sinceDate: new Date("2020-01-01").toISOString(),
      completedAt: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
    });

    await expect(getStaffRevenue(2)).rejects.toThrow(/has not been swept/);
  });

  it("refuses a mirror holding invoices read before their lines", async () => {
    // A row the deep sweep has not re-read yet would count as nothing.
    await factory.StripeInvoiceSync.create();
    await createTeam({ interval: "month", stripeCustomerId: "cus_staff_old" });
    await factory.StripeInvoice.create({
      stripeCustomerId: "cus_staff_old",
      stripeCreatedAt: new Date().toISOString(),
    });

    await expect(getStaffRevenue(1)).rejects.toThrow(/read before their lines/);
  });

  it("reports the window from the mirror, line by line", async () => {
    // The mirror below recomputes the running month's share by hand, so it
    // has to divide by the same instant the reader did. Mid-month, so the
    // month has a share to be partial of, and only `Date` is faked: the
    // pool's timers have to keep running, and Postgres keeps its own clock
    // either way.
    vi.useFakeTimers({ toFake: ["Date"] });
    const realNow = new Date();
    vi.setSystemTime(
      new Date(
        Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth(), 15, 12),
      ),
    );

    try {
      const now = new Date();
      const lastMonth = new Date(
        startOfUTCMonth(now, -1).getTime() + 5 * 24 * 3600 * 1000,
      );

      await factory.StripeInvoiceSync.create();
      const monthly = await createTeam({
        interval: "month",
        stripeCustomerId: "cus_staff_monthly",
      });
      const yearly = await createTeam({
        interval: "year",
        stripeCustomerId: "cus_staff_yearly",
      });
      // A churned team keeps the invoices it was already sent.
      const churned = await factory.TeamAccount.create({
        stripeCustomerId: "cus_staff_churned",
      });

      await createInvoice({
        customer: "cus_staff_monthly",
        at: lastMonth,
        lines: [{ amount: 50_000, interval: "month" }],
      });
      // A one-off of a team billed by the month is a monthly bill.
      await createInvoice({
        customer: "cus_staff_monthly",
        at: now,
        billingReason: "manual",
        lines: [{ amount: 10_000, interval: null }],
      });
      // A zero invoice is not a team being invoiced.
      await createInvoice({
        customer: "cus_staff_monthly",
        at: lastMonth,
        lines: [{ amount: 0, interval: "month", usageType: "metered" }],
      });
      // Credited in full: what it was raised for came back.
      await createInvoice({
        customer: "cus_staff_churned",
        at: lastMonth,
        credited: 20_000,
        lines: [{ amount: 20_000, interval: "month" }],
      });
      await createInvoice({
        customer: "cus_staff_churned",
        at: new Date(lastMonth.getTime() + 24 * 3600 * 1000),
        lines: [{ amount: 25_000, interval: "month" }],
      });
      // Not an Argos team: not this page's.
      await createInvoice({
        customer: "cus_staff_random",
        at: lastMonth,
        lines: [{ amount: 99_900, interval: "month" }],
      });
      // The annual renewal: twelve months of plan from this month's start,
      // and the overage the year before ran up, billed with it.
      await createInvoice({
        customer: "cus_staff_yearly",
        at: startOfUTCMonth(now, 0),
        lines: [
          {
            amount: 120_000,
            interval: "year",
            from: startOfUTCMonth(now, 0),
            to: startOfUTCMonth(now, 12),
          },
          {
            amount: 7_000,
            interval: "year",
            usageType: "metered",
            from: startOfUTCMonth(now, -12),
            to: startOfUTCMonth(now, 0),
          },
        ],
      });
      // An upsell raised by hand later in the term: it counts from its own day
      // to the end of the contract year, not over the year that follows it.
      const upsellAt = new Date(
        startOfUTCMonth(now, 0).getTime() + 5 * 24 * 3600 * 1000,
      );
      await createInvoice({
        customer: "cus_staff_yearly",
        at: upsellAt,
        billingReason: "manual",
        lines: [{ amount: 60_000, interval: null }],
      });
      // The same team's monthly bill from before its conversion: history the
      // present interval must not erase.
      await createInvoice({
        customer: "cus_staff_yearly",
        at: lastMonth,
        lines: [{ amount: 30_000, interval: "month" }],
      });

      const result = await getStaffRevenue(2);

      expect(result.months).toHaveLength(2);
      const [last, current] = result.months;
      invariant(last && current);

      expect(last.monthlyPlans).toEqual({
        revenue: 1050,
        teamsCount: 3,
        foreignRevenue: 0,
        fixedRateRevenue: 0,
      });
      // The teams behind the month are read on their own, a month at a time.
      const lastMonthTeams = await getStaffRevenueMonthTeams(
        startOfUTCMonth(now, -1),
      );
      expect(lastMonthTeams.map((team) => [team.slug, team.revenue])).toEqual([
        [monthly.slug, 500],
        [yearly.slug, 300],
        [churned.slug, 250],
      ]);
      expect(last.yearlyPlans.revenue).toBe(0);
      expect(last.annualOverage.revenue).toBe(0);

      // The overage billed at the renewal is the running month's, in a band
      // of its own.
      expect(current.annualOverage).toEqual({
        revenue: 70,
        teamsCount: 1,
        foreignRevenue: 0,
        fixedRateRevenue: 0,
      });
      expect(current.monthlyPlans.revenue).toBe(100);
      expect(current.monthlyPlans.teamsCount).toBe(1);
      await expect(
        getStaffRevenueMonthTeams(startOfUTCMonth(now, 0)),
      ).resolves.toHaveLength(1);

      // The running month is only as long as it has been, so the contract's
      // share of it is as partial as the invoices beside it.
      const elapsed = now.getTime() - startOfUTCMonth(now, 0).getTime();
      const term =
        startOfUTCMonth(now, 12).getTime() - startOfUTCMonth(now, 0).getTime();
      const upsellTerm =
        startOfUTCMonth(now, 12).getTime() - upsellAt.getTime();
      expect(current.yearlyPlans.revenue).toBeCloseTo(
        (1200 * elapsed) / term +
          (600 * (now.getTime() - upsellAt.getTime())) / upsellTerm,
        3,
      );
      expect(current.yearlyPlans.teamsCount).toBe(1);
      expect(current.revenue).toBeCloseTo(
        current.monthlyPlans.revenue +
          current.yearlyPlans.revenue +
          current.annualOverage.revenue,
        6,
      );

      // The contract is its year's plan and the upsell, a twelfth a month,
      // each invoice listed against the contract year.
      expect(
        result.yearlyContracts.map((contract) => [
          contract.slug,
          contract.amount,
          contract.monthlyRevenue,
        ]),
      ).toEqual([[yearly.slug, 1800, 150]]);
      const contract = result.yearlyContracts[0];
      invariant(contract);
      expect(contract.awaitingPayment).toBe(false);
      expect(
        contract.invoices.map((invoice) => [
          invoice.amount,
          invoice.coveredFrom.getTime(),
          invoice.coveredUntil.getTime(),
        ]),
      ).toEqual([
        [
          600,
          startOfUTCMonth(now, 0).getTime(),
          startOfUTCMonth(now, 12).getTime(),
        ],
        [
          1200,
          startOfUTCMonth(now, 0).getTime(),
          startOfUTCMonth(now, 12).getTime(),
        ],
      ]);

      // The projection carries the contract to the end of the month, where
      // the month itself stops at today. That difference is what it is for.
      const runningMonth =
        startOfUTCMonth(now, 1).getTime() - startOfUTCMonth(now, 0).getTime();
      expect(result.projection.yearlyPlans).toBeCloseTo(
        (1200 * runningMonth) / term +
          (600 * (startOfUTCMonth(now, 1).getTime() - upsellAt.getTime())) /
            upsellTerm,
        3,
      );
      expect(result.projection.annualOverage).toBe(70);
    } finally {
      vi.useRealTimers();
    }
  });

  it("converts at the rate Stripe settled each invoice at", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const realNow = new Date();
    vi.setSystemTime(
      new Date(
        Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth(), 15, 12),
      ),
    );

    try {
      const now = new Date();
      await factory.StripeInvoiceSync.create();
      await createTeam({ interval: "month", stripeCustomerId: "cus_card" });
      await createTeam({ interval: "month", stripeCustomerId: "cus_wire" });

      // Paid by card: Stripe settled it, at its own rate.
      await createInvoice({
        customer: "cus_card",
        at: new Date(now.getTime() - 24 * 3600 * 1000),
        currency: "usd",
        eurRate: 0.9,
        lines: [{ amount: 100_000, interval: "month" }],
      });
      // Paid by wire, out of band: no rate of its own, so the one Stripe
      // settled nearest to it.
      await createInvoice({
        customer: "cus_wire",
        at: now,
        currency: "usd",
        lines: [{ amount: 50_000, interval: "month" }],
      });

      const result = await getStaffRevenue(1);
      const month = result.months[0];
      invariant(month);
      expect(month.monthlyPlans).toEqual({
        revenue: 1350,
        teamsCount: 2,
        foreignRevenue: 1350,
        fixedRateRevenue: 0,
      });
      expect(result.fixedEurPerUsd).toBe(0.855);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the fixed rate where Stripe settled nothing", async () => {
    const now = new Date();
    await factory.StripeInvoiceSync.create();
    await createTeam({ interval: "month", stripeCustomerId: "cus_unsettled" });
    await createInvoice({
      customer: "cus_unsettled",
      at: now,
      currency: "usd",
      status: "open",
      lines: [{ amount: 100_000, interval: "month" }],
    });

    const result = await getStaffRevenue(1);
    const month = result.months[0];
    invariant(month);
    expect(month.monthlyPlans.revenue).toBeCloseTo(855, 6);
    expect(month.monthlyPlans.fixedRateRevenue).toBeCloseTo(855, 6);
  });

  it("estimates the running month's bills that have not been raised", async () => {
    // A cycle that falls later in the month has invoiced nothing yet, and the
    // month would read as if the team had left. This is the line that says
    // otherwise, priced off the usage the period has accumulated — the same
    // reading the team directory prices it at.
    //
    // The clock is pinned to the middle of the month because that is the whole
    // subject: which side of the month's end a cycle falls on decides whether
    // it is this month's bill, and a suite run on the 31st would have no day
    // left to place one in. Only `Date` is faked — the pool's timers have to
    // keep running, and Postgres keeps its own clock either way.
    vi.useFakeTimers({ toFake: ["Date"] });
    const realNow = new Date();
    vi.setSystemTime(
      new Date(
        Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth(), 15, 12),
      ),
    );

    try {
      const now = new Date();
      await factory.StripeInvoiceSync.create();

      const plan = await factory.Plan.create({
        usageBased: true,
        interval: "month",
        includedScreenshots: 1000,
      });
      const user = await factory.User.create();

      /** A team billed on `dayOfMonth`, with the usage its bill will read. */
      const createPendingTeam = async (team: {
        slug: string;
        dayOfMonth: number;
        screenshotCount: number;
      }) => {
        const account = await factory.TeamAccount.create({
          stripeCustomerId: `cus_${team.slug}`,
        });
        // A month back, so the period the anniversary anchors is the one
        // running now.
        const startDate = new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth() - 1,
            team.dayOfMonth,
            9,
          ),
        ).toISOString();
        await factory.Subscription.create({
          accountId: account.id,
          planId: plan.id,
          currency: "eur",
          provider: "stripe",
          stripeSubscriptionId: `sub_${team.slug}`,
          subscriberId: user.id,
          startDate,
          createdAt: startDate,
          status: "active",
          flatPrice: 100,
          additionalScreenshotPrice: 0.01,
        });
        const project = await factory.Project.create({ accountId: account.id });
        await factory.ScreenshotBucket.create({
          projectId: project.id,
          screenshotCount: team.screenshotCount,
          createdAt: new Date(now.getTime() - 24 * 3600 * 1000).toISOString(),
        });
        return { account, stripeCustomerId: `cus_${team.slug}` };
      };

      const pending = await createPendingTeam({
        slug: "staff_pending",
        // The 20th, so its period closes inside this month and after today.
        dayOfMonth: 20,
        screenshotCount: 3000,
      });
      // The 10th: its cycle already came round this month, and the next one
      // falls in the month after. Whatever it was billed on the 10th is a fact
      // of this month that the mirror carries — or does not, when a sweep is
      // behind or the invoice is still a draft — but the bill this period ends
      // on belongs to next month either way.
      await createPendingTeam({
        slug: "staff_billed_already",
        dayOfMonth: 10,
        screenshotCount: 9000,
      });

      // Raised mid-month on the pending team, and not by its cycle: an upgrade
      // prorated on the spot. Its own bill is still due on the 20th, so the
      // month has both to report — the proration as invoiced, the cycle as
      // estimated.
      await createInvoice({
        customer: pending.stripeCustomerId,
        at: now,
        billingReason: "subscription_update",
        lines: [{ amount: 1_200, interval: "month" }],
      });

      const result = await getStaffRevenue(1);
      const current = result.months[0];
      invariant(current);
      // The team billed on the 10th is nowhere: its cycle has come round, and
      // the next one belongs to the month after. The pending team is there
      // twice — the proration it was sent, and the bill it is still owed.
      const teams = await getStaffRevenueMonthTeams(now);
      expect(teams.map((team) => team.slug)).toEqual([
        pending.account.slug,
        pending.account.slug,
      ]);
      const line = teams.find((team) => team.estimatedAt !== null);
      invariant(line);

      // The plan's own amount, plus the two thousand screenshots past the quota.
      expect(line.amount).toBe(120);
      expect(line.revenue).toBe(120);
      expect(line.screenshotsCount).toBe(3000);
      expect(line.invoices).toEqual([]);
      expect(line.estimatedAt).toBeInstanceOf(Date);
      // An estimate is not revenue: the month reports what was invoiced, which
      // here is the proration alone.
      expect(current.monthlyPlans).toEqual({
        revenue: 12,
        teamsCount: 1,
        foreignRevenue: 0,
        fixedRateRevenue: 0,
      });
      // Where the month is heading is the other question: the proration it has
      // been sent, and the cycle bill it has not.
      expect(result.projection.monthlyPlans).toBe(132);
      expect(result.projection.estimated).toBe(120);
      expect(result.projection.revenue).toBe(132);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists a contract that ran out mid-month", async () => {
    // It paid for the days before it ended, so it is in the month's figure,
    // and the table lists every contract the figure is made of.
    const now = new Date();
    await factory.StripeInvoiceSync.create({
      sinceDate: new Date("2020-01-01").toISOString(),
    });
    await createTeam({
      interval: "year",
      stripeCustomerId: "cus_staff_expired",
    });
    const endedOn = new Date(
      startOfUTCMonth(now, 0).getTime() + 10 * 24 * 3600 * 1000,
    );
    await createInvoice({
      customer: "cus_staff_expired",
      at: startOfUTCMonth(now, -12),
      lines: [
        {
          amount: 120_000,
          interval: "year",
          from: startOfUTCMonth(now, -12),
          to: endedOn,
        },
      ],
    });

    const result = await getStaffRevenue(1);

    const month = result.months[0];
    invariant(month);
    expect(month.yearlyPlans.teamsCount).toBe(1);
    expect(result.yearlyContracts).toHaveLength(1);
    const contract = result.yearlyContracts[0];
    invariant(contract);
    // Twelve months and ten days of it, so a little under a twelfth a month.
    expect(contract.monthlyRevenue).toBeLessThan(100);
    expect(contract.monthlyRevenue).toBeGreaterThan(97);
  });

  it("prices each month's marketplace book from the subscriptions it ran", async () => {
    const now = new Date();
    await factory.StripeInvoiceSync.create({
      sinceDate: new Date("2020-01-01").toISOString(),
    });
    const plan = await factory.Plan.create({
      usageBased: false,
      githubMonthlyPriceCents: 10_000,
    });
    const user = await factory.User.create();

    async function subscribe(options: { endDate?: string; planId?: string }) {
      const account = await factory.TeamAccount.create({});
      await factory.Subscription.create({
        accountId: account.id,
        planId: options.planId ?? plan.id,
        provider: "github",
        subscriberId: user.id,
        startDate: startOfUTCMonth(now, -6).toISOString(),
        endDate: options.endDate ?? null,
        status: "active",
      });
    }

    // One still running, and one that left when this month opened: the months
    // it ran through earned what it was subscribed for, whatever it does now.
    await subscribe({});
    await subscribe({ endDate: startOfUTCMonth(now, 0).toISOString() });
    // An unpriced plan is not a marketplace listing, so it counts nothing.
    const unpriced = await factory.Plan.create({ usageBased: true });
    await subscribe({ planId: unpriced.id });

    const result = await getStaffRevenue(2);
    const [last, current] = result.months;
    invariant(last && current);

    // No dollar was ever settled through Stripe here, so the fixed rate.
    expect(last.githubPlans.teamsCount).toBe(2);
    expect(last.githubPlans.revenue).toBe(
      toEuros({ amount: 200, currency: "usd" }),
    );
    // The one that left is gone from this month, and only from this one —
    // and what the month has earned so far is the share of it gone by, like
    // the figures beside it.
    expect(current.githubPlans.teamsCount).toBe(1);
    const monthMs =
      startOfUTCMonth(now, 1).getTime() - startOfUTCMonth(now, 0).getTime();
    const elapsed = now.getTime() - startOfUTCMonth(now, 0).getTime();
    expect(current.githubPlans.revenue).toBeCloseTo(
      toEuros({ amount: 100 * (elapsed / monthMs), currency: "usd" }),
      3,
    );
    // Inside the figure the cards report, like the bands beside it: the card
    // states one amount and prints the bands under it.
    expect(current.revenue).toBe(
      current.monthlyPlans.revenue +
        current.yearlyPlans.revenue +
        current.annualOverage.revenue +
        current.githubPlans.revenue,
    );
  });

  it("reports an open annual invoice as awaiting payment, counted", async () => {
    const now = new Date();
    await factory.StripeInvoiceSync.create();
    await createTeam({
      interval: "year",
      stripeCustomerId: "cus_staff_open",
    });
    // Raised by hand for a year of its own.
    await createInvoice({
      customer: "cus_staff_open",
      at: now,
      status: "open",
      billingReason: "manual",
      lines: [
        {
          amount: 120_000,
          interval: null,
          from: startOfUTCMonth(now, 0),
          to: startOfUTCMonth(now, 12),
        },
      ],
    });

    const result = await getStaffRevenue(1);

    const contract = result.yearlyContracts[0];
    invariant(contract);
    expect(contract.amount).toBe(1200);
    expect(contract.monthlyRevenue).toBe(100);
    expect(contract.awaitingPayment).toBe(true);
    const month = result.months[0];
    invariant(month);
    const elapsed = now.getTime() - startOfUTCMonth(now, 0).getTime();
    const term =
      startOfUTCMonth(now, 12).getTime() - startOfUTCMonth(now, 0).getTime();
    expect(month.yearlyPlans.revenue).toBeCloseTo((1200 * elapsed) / term, 3);
    expect(month.yearlyPlans.teamsCount).toBe(1);
  });

  it("projects where a contract's term lands at the rate it has run at", async () => {
    // What a renewal is argued over: a customer already past the quota it was
    // sold is one nobody should be re-signing at last year's price, and the
    // figure to open the conversation with is where the year lands, not where
    // it stands today.
    //
    // The clock is pinned to the exact middle of a calendar year and the
    // subscription anchored to its first day, so the term has run for exactly
    // half of itself: a trend carried forward doubles, and every figure below
    // comes out exact rather than approximate. Only `Date` is faked — the
    // pool's timers have to keep running, and Postgres keeps its own clock.
    vi.useFakeTimers({ toFake: ["Date"] });
    const year = new Date().getFullYear();
    const termStart = new Date(year, 0, 1);
    const termEnd = new Date(year + 1, 0, 1);
    vi.setSystemTime(new Date((termStart.getTime() + termEnd.getTime()) / 2));

    try {
      await factory.StripeInvoiceSync.create({
        sinceDate: new Date("2020-01-01").toISOString(),
      });

      const plan = await factory.Plan.create({
        usageBased: true,
        interval: "year",
        includedScreenshots: 400,
      });
      const account = await factory.TeamAccount.create({
        stripeCustomerId: "cus_staff_term",
      });
      const user = await factory.User.create();
      const anchoredAt = new Date(year - 2, 0, 1).toISOString();
      await factory.Subscription.create({
        accountId: account.id,
        planId: plan.id,
        currency: "eur",
        provider: "stripe",
        stripeSubscriptionId: "sub_staff_term",
        subscriberId: user.id,
        // The first day of a year, so the anniversary the term opens on is the
        // first day of this one.
        startDate: anchoredAt,
        createdAt: anchoredAt,
        status: "active",
        flatPrice: 1200,
        additionalScreenshotPrice: 0.01,
      });
      const project = await factory.Project.create({ accountId: account.id });
      await factory.ScreenshotBucket.create({
        projectId: project.id,
        screenshotCount: 1000,
        createdAt: new Date(
          termStart.getTime() + 24 * 3600 * 1000,
        ).toISOString(),
      });
      await createInvoice({
        customer: "cus_staff_term",
        at: termStart,
        lines: [
          { amount: 120_000, interval: "year", from: termStart, to: termEnd },
        ],
      });

      const result = await getStaffRevenue(1);

      const contract = result.yearlyContracts[0];
      invariant(contract);
      const { usage } = contract;
      invariant(usage);
      expect(usage.periodFrom.getTime()).toBe(termStart.getTime());
      expect(usage.periodEndsAt.getTime()).toBe(termEnd.getTime());
      expect(usage.screenshotsCount).toBe(1000);
      expect(usage.includedScreenshots).toBe(400);
      // Six hundred past the quota, at a cent each.
      expect(usage.additionalCost).toBeCloseTo(6, 6);
      // Half the term gone, so the year doubles what it has run up — and the
      // overage is what is left of that once the quota is taken off, priced at
      // the rate the term has already been billed at.
      expect(usage.projectedScreenshotsCount).toBe(2000);
      expect(usage.projectedAdditionalCost).toBeCloseTo(16, 6);

      // The overage is not invoiced until the renewal, so the month's yearly
      // band is the contract alone.
      const month = result.months[0];
      invariant(month);
      const monthStart = startOfUTCMonth(new Date(), 0).getTime();
      const elapsedInMonth = Date.now() - monthStart;
      expect(month.yearlyPlans.revenue).toBeCloseTo(
        (1200 * elapsedInMonth) / (termEnd.getTime() - termStart.getTime()),
        6,
      );
      expect(month.annualOverage.revenue).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
