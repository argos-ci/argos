import { expect } from "@playwright/test";

import {
  Account,
  StripeInvoice,
  Subscription,
} from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, screenshot } from "./util";

loggedTest(
  "team billing - an unpaid invoice is paid before subscribing again",
  async ({ page, team, auth, plan }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const { slug } = team.account;
    // The fixture team is on a forced plan: drop it so the ended subscription
    // is what the plan card reads.
    await Account.query()
      .findById(team.account.id)
      .patch({ forcedPlanId: null, stripeCustomerId: `cus_${slug}` });
    await Subscription.query().insert({
      planId: plan.id,
      accountId: team.account.id,
      provider: "stripe",
      stripeSubscriptionId: `sub_${slug}`,
      subscriberId: auth.user.id,
      startDate: new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString(),
      endDate: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      paymentMethodFilled: true,
      status: "canceled",
    });
    await StripeInvoice.query().insert({
      stripeInvoiceId: `in_${slug}`,
      stripeCustomerId: `cus_${slug}`,
      stripeSubscriptionId: `sub_${slug}`,
      stripeCreatedAt: new Date(
        Date.now() - 30 * 24 * 3600 * 1000,
      ).toISOString(),
      // Before the window of the staff revenue page, which sums every team in
      // the database the specs share and fails on an invoice without lines.
      finalizedAt: new Date(
        Date.now() - 5 * 365 * 24 * 3600 * 1000,
      ).toISOString(),
      status: "uncollectible",
      billingReason: "subscription_cycle",
      currency: "usd",
      total: 60_911,
      totalExcludingTax: 60_911,
      creditedAmountExcludingTax: 0,
      refundedAmount: 0,
      hostedInvoiceUrl: "https://invoice.stripe.com/i/test",
    });

    await page.goto(`/${slug}/settings/billing`);

    // The banner and the plan card both hand over the invoice, and nothing on
    // the page offers a subscription the server would refuse.
    await expect(
      page.getByText("Your team has an unpaid invoice of"),
    ).toHaveCount(2);
    const payLinks = page.getByRole("link", { name: "Pay invoice" });
    await expect(payLinks).toHaveCount(2);
    await expect(payLinks.first()).toHaveAttribute(
      "href",
      /\/invoices\/\d+\/view$/,
    );
    await expect(page.getByRole("button", { name: "Subscribe" })).toHaveCount(
      0,
    );
    await screenshot(page, "team-billing-unpaid-invoice");
  },
);
