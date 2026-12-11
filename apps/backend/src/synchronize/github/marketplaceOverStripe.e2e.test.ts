import { beforeEach, describe, expect, it, vi } from "vitest";

import { Subscription } from "@/database/models";
import type { Account, Plan, StripeInvoice } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import * as discord from "@/discord";
import * as notification from "@/notification";
import {
  assertNoUnpaidInvoice,
  getUnpaidInvoice,
} from "@/stripe/unpaid-invoice";

import { cancelSubscription, ignorePurchaseOverStripe } from "./eventHelpers";
import { updateSubscription } from "./updateSubscription";

describe("GitHub Marketplace events on a team billed through Stripe", () => {
  let account: Account;
  let stripePlan: Plan;
  let githubPlan: Plan;
  let owner: { id: string };

  beforeEach(async () => {
    await setupDatabase();
    vi.restoreAllMocks();

    const [team, user] = await Promise.all([
      factory.Team.create(),
      factory.User.create(),
    ]);
    [account, stripePlan, githubPlan] = await Promise.all([
      factory.TeamAccount.create({ teamId: team.id }),
      factory.Plan.create({ usageBased: true, includedScreenshots: 35_000 }),
      // Bigger than the Stripe plan: the one `getActiveSubscription` would
      // pick if both were recorded.
      factory.Plan.create({ usageBased: false, includedScreenshots: 150_000 }),
    ]);
    owner = user;
    await factory.TeamUser.create({
      teamId: team.id,
      userId: user.id,
      userLevel: "owner",
    });
  });

  function createStripeSubscription(props: Partial<Subscription>) {
    return factory.Subscription.create({
      accountId: account.id,
      planId: stripePlan.id,
      subscriberId: owner.id,
      provider: "stripe",
      stripeSubscriptionId: "sub_marketplace_over_stripe",
      status: "active",
      paymentMethodFilled: true,
      ...props,
    });
  }

  function createGithubSubscription() {
    return factory.Subscription.create({
      accountId: account.id,
      planId: githubPlan.id,
      provider: "github",
      status: "active",
    });
  }

  function getChangedPayload() {
    return {
      effective_date: new Date().toISOString(),
      marketplace_purchase: {
        plan: { id: githubPlan.githubPlanId ?? 0 },
        free_trial_ends_on: null,
      },
    };
  }

  describe("ignorePurchaseOverStripe", () => {
    it.each(["active", "past_due", "unpaid"] as const)(
      "ignores the purchase while the Stripe subscription is %s",
      async (status) => {
        const send = vi
          .spyOn(notification, "sendNotification")
          .mockResolvedValue(undefined);
        const notifyDiscord = vi
          .spyOn(discord, "notifyDiscord")
          .mockResolvedValue(undefined);
        await createStripeSubscription({ status });

        await expect(
          ignorePurchaseOverStripe({ account, plan: githubPlan }),
        ).resolves.toBe(true);

        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "marketplace_purchase_ignored",
            recipients: [owner.id],
          }),
        );
        expect(notifyDiscord).toHaveBeenCalledOnce();
      },
    );

    it("still ignores the purchase when telling about it fails", async () => {
      vi.spyOn(notification, "sendNotification").mockRejectedValue(
        new Error("queue down"),
      );
      vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
      await createStripeSubscription({});

      await expect(
        ignorePurchaseOverStripe({ account, plan: githubPlan }),
      ).resolves.toBe(true);
    });

    it.each([
      ["has no subscription", null],
      ["is on a Stripe trial", { status: "trialing" }],
      [
        "has ended its Stripe subscription",
        {
          status: "canceled",
          endDate: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    ] as const)("applies the purchase when the team %s", async (_, props) => {
      const send = vi
        .spyOn(notification, "sendNotification")
        .mockResolvedValue(undefined);
      if (props) {
        await createStripeSubscription(props);
      }

      await expect(
        ignorePurchaseOverStripe({ account, plan: githubPlan }),
      ).resolves.toBe(false);
      expect(send).not.toHaveBeenCalled();
    });
  });

  describe("with an invoice left unpaid on an ended subscription", () => {
    async function createEndedSubscriptionInvoice(
      props: Partial<StripeInvoice>,
    ) {
      await account.$query().patch({ stripeCustomerId: "cus_unpaid" });
      account.stripeCustomerId = "cus_unpaid";
      const subscription = await createStripeSubscription({
        status: "canceled",
        endDate: new Date(Date.now() - 60_000).toISOString(),
      });
      return factory.StripeInvoice.create({
        stripeCustomerId: "cus_unpaid",
        stripeSubscriptionId: subscription.stripeSubscriptionId,
        status: "uncollectible",
        currency: "usd",
        total: 60_911,
        ...props,
      });
    }

    it.each(["open", "uncollectible"])(
      "ignores the purchase while the invoice is %s",
      async (status) => {
        const send = vi
          .spyOn(notification, "sendNotification")
          .mockResolvedValue(undefined);
        vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
        await createEndedSubscriptionInvoice({ status });

        await expect(
          ignorePurchaseOverStripe({ account, plan: githubPlan }),
        ).resolves.toBe(true);

        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "marketplace_purchase_ignored",
            data: expect.objectContaining({ unpaidInvoiceTotal: "$609.11" }),
          }),
        );
        await expect(assertNoUnpaidInvoice(account)).rejects.toMatchObject({
          statusCode: 409,
        });
      },
    );

    it.each(["paid", "void"])(
      "applies the purchase once the invoice is %s",
      async (status) => {
        await createEndedSubscriptionInvoice({ status });

        await expect(
          ignorePurchaseOverStripe({ account, plan: githubPlan }),
        ).resolves.toBe(false);
        await expect(assertNoUnpaidInvoice(account)).resolves.toBeUndefined();
      },
    );

    const PLAN_LINE = {
      amount: 10_000,
      periodStart: "2026-01-15T00:00:00.000Z",
      periodEnd: "2026-02-15T00:00:00.000Z",
      interval: "month",
      usageType: "licensed",
      flatFee: false,
      proration: false,
    };
    const USAGE_LINE = { ...PLAN_LINE, amount: 50_911, usageType: "metered" };

    it("does not hold the first charge of a converted trial against the team", async () => {
      await createEndedSubscriptionInvoice({
        total: 10_000,
        lines: [PLAN_LINE, { ...USAGE_LINE, amount: 0 }],
      });

      await expect(getUnpaidInvoice(account)).resolves.toBeNull();
      await expect(
        ignorePurchaseOverStripe({ account, plan: githubPlan }),
      ).resolves.toBe(false);
    });

    it("holds a first charge that bills usage", async () => {
      const invoice = await createEndedSubscriptionInvoice({
        lines: [PLAN_LINE, USAGE_LINE],
      });

      await expect(getUnpaidInvoice(account)).resolves.toMatchObject({
        id: invoice.id,
      });
    });

    it("holds a plan-only charge once the subscription has paid an invoice", async () => {
      const invoice = await createEndedSubscriptionInvoice({
        total: 10_000,
        lines: [PLAN_LINE],
      });
      await factory.StripeInvoice.create({
        stripeCustomerId: invoice.stripeCustomerId,
        stripeSubscriptionId: invoice.stripeSubscriptionId,
        status: "paid",
        lines: [PLAN_LINE],
      });

      await expect(getUnpaidInvoice(account)).resolves.toMatchObject({
        id: invoice.id,
      });
    });

    it("leaves out the invoice of another team billed on the same customer", async () => {
      const invoice = await createEndedSubscriptionInvoice({});
      const other = await factory.TeamAccount.create({
        stripeCustomerId: "cus_unpaid",
      });

      await expect(getUnpaidInvoice(other)).resolves.toBeNull();
      await expect(getUnpaidInvoice(account)).resolves.toMatchObject({
        id: invoice.id,
      });
    });
  });

  it("leaves a Stripe trial running when the Marketplace plan changes", async () => {
    vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
    const stripeSubscription = await createStripeSubscription({
      status: "trialing",
    });

    await updateSubscription(getChangedPayload(), account);

    const subscriptions = await Subscription.query()
      .where({ accountId: account.id })
      .orderBy("id");
    expect(
      subscriptions.map(({ id, provider, status, endDate }) => ({
        id,
        provider,
        status,
        endDate,
      })),
    ).toEqual([
      {
        id: stripeSubscription.id,
        provider: "stripe",
        status: "trialing",
        endDate: null,
      },
      expect.objectContaining({ provider: "github", status: "active" }),
    ]);
  });

  it("ends the replaced subscription when the Marketplace plan changes", async () => {
    const notifyDiscord = vi
      .spyOn(discord, "notifyDiscord")
      .mockResolvedValue(undefined);
    const previousPlan = await factory.Plan.create({
      name: "previous",
      includedScreenshots: 35_000,
      githubMonthlyPriceCents: 10_000,
    });
    await githubPlan.$query().patch({ githubMonthlyPriceCents: 50_000 });
    githubPlan.githubMonthlyPriceCents = 50_000;
    const replaced = await factory.Subscription.create({
      accountId: account.id,
      planId: previousPlan.id,
      provider: "github",
      status: "active",
    });

    await updateSubscription(getChangedPayload(), account);

    const subscriptions = await Subscription.query()
      .where({ accountId: account.id })
      .orderBy("id");
    expect(subscriptions).toMatchObject([
      // Ended, and nobody asked to cancel it.
      { id: replaced.id, status: "canceled", canceledAt: null },
      { provider: "github", status: "active", endDate: null },
    ]);
    expect(subscriptions[0]?.endDate).not.toBeNull();
    expect(notifyDiscord).toHaveBeenCalledWith({
      content: expect.stringContaining(
        "Plan changed: Previous ($100/month) → Pro ($500/month)",
      ),
    });
  });

  it("cancels the Marketplace subscription even when Stripe's is the active one", async () => {
    vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
    const [stripeSubscription, githubSubscription] = await Promise.all([
      createStripeSubscription({ status: "trialing" }),
      createGithubSubscription(),
    ]);
    // Smaller than the Stripe plan, which `getActiveSubscription` then picks.
    await githubPlan.$query().patch({ includedScreenshots: 10_000 });

    await cancelSubscription(
      { effective_date: new Date().toISOString() },
      account,
    );

    const [stripeAfter, githubAfter] = await Promise.all([
      Subscription.query().findById(stripeSubscription.id).throwIfNotFound(),
      Subscription.query().findById(githubSubscription.id).throwIfNotFound(),
    ]);
    expect(githubAfter.status).toBe("canceled");
    expect(stripeAfter.status).toBe("trialing");
  });
});
