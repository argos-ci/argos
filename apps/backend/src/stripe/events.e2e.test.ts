import { invariant } from "@argos/util/invariant";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Account, Plan, Subscription, TeamOutreach } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import * as discord from "@/discord";

import {
  CANCEL_SUBSCRIPTION_EVENT_PAYLOAD,
  CANCELLATION_FEEDBACK_UPDATED_SUBSCRIPTION_EVENT_PAYLOAD,
  PAST_DUE_SUBSCRIPTION,
  PAST_DUE_SUBSCRIPTION_EVENT_DATA,
  STRIPE_PRODUCT_ID,
  TRIALING_CUSTOMER_ID,
  TRIALING_SUBSCRIPTION_ID,
  TRIALING_SUBSCRIPTION_WITH_PAYMENT_METHOD,
} from "./fixtures/cancel-subscription-event-payload";
import { createTestMinuteItem } from "./fixtures/trial-subscription";
import { handleStripeEvent, stripe } from "./index";

/** A customer's subscriptions, as the auto-paginated list returns them. */
function mockSubscriptionList(subscriptions: Stripe.Subscription[]) {
  return vi.spyOn(stripe.subscriptions, "list").mockReturnValue({
    autoPagingToArray: async () => subscriptions,
  } as unknown as Stripe.ApiListPromise<Stripe.Subscription>);
}

describe("handleStripeEvent", () => {
  beforeEach(async () => {
    await setupDatabase();
    vi.restoreAllMocks();

    const [user, account, plan] = await Promise.all([
      factory.User.create(),
      factory.TeamAccount.create(),
      factory.Plan.create({ stripeProductId: STRIPE_PRODUCT_ID }),
    ]);
    await factory.Subscription.create({
      accountId: account.id,
      subscriberId: user.id,
      planId: plan.id,
      provider: "stripe",
      stripeSubscriptionId: CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data.object.id,
      status: "active",
    });
  });

  describe("customer.subscription.updated", () => {
    it("sends a discord notification when cancellation feedback is updated", async () => {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
        CANCELLATION_FEEDBACK_UPDATED_SUBSCRIPTION_EVENT_PAYLOAD.data
          .object as Stripe.Response<Stripe.Subscription>,
      );

      await handleStripeEvent({
        type: "customer.subscription.updated",
        data: CANCELLATION_FEEDBACK_UPDATED_SUBSCRIPTION_EVENT_PAYLOAD.data,
      });

      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      const content = send.mock.calls[0][0].content;
      expect(content).toContain("Subscription has been marked to cancel");
      expect(content).toContain("Reason: too_expensive");
    });

    describe("with a staff follow-up on the cancellation", () => {
      const scheduled = CANCELLATION_FEEDBACK_UPDATED_SUBSCRIPTION_EVENT_PAYLOAD
        .data.object as Stripe.Subscription;

      async function followUp() {
        const subscription = await Subscription.query()
          .findOne({ stripeSubscriptionId: scheduled.id })
          .throwIfNotFound();
        await subscription
          .$query()
          .patch({ endDate: new Date(Date.now() + 86_400_000).toISOString() });
        const account = await Account.query()
          .findById(subscription.accountId)
          .throwIfNotFound();
        invariant(account.teamId, "team account has no team");
        await TeamOutreach.query().insert({
          teamId: account.teamId,
          userId: null,
          subscriptionId: subscription.id,
          type: "cancellation",
        });
        return subscription;
      }

      async function sync(stripeSubscription: Stripe.Subscription) {
        vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
        vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(
          stripeSubscription as Stripe.Response<Stripe.Subscription>,
        );
        await handleStripeEvent({
          type: "customer.subscription.updated",
          data: { object: stripeSubscription },
        });
      }

      it("takes the follow-up back when the cancellation is called off", async () => {
        const subscription = await followUp();
        await sync({ ...scheduled, cancel_at: null, ended_at: null });
        await expect(
          TeamOutreach.query().where("subscriptionId", subscription.id),
        ).resolves.toHaveLength(0);
      });

      it("keeps the follow-up while the cancellation stands", async () => {
        const subscription = await followUp();
        await sync(scheduled);
        await expect(
          TeamOutreach.query().where("subscriptionId", subscription.id),
        ).resolves.toHaveLength(1);
      });
    });

    it.each([
      { metadata: { includedTestMinutes: "250000" }, included: 250_000 },
      // Left to the plan, and reported.
      { metadata: { includedTestMinutes: "250 000" }, included: null },
      { metadata: {}, included: null },
    ])(
      "reads test minutes off a plan price with $metadata and no included screenshots",
      async ({ metadata, included }) => {
        const [planItem] = PAST_DUE_SUBSCRIPTION.items.data;
        invariant(planItem, "The fixture has a plan item");
        const object = {
          ...PAST_DUE_SUBSCRIPTION,
          items: {
            data: [
              createTestMinuteItem(0.0015),
              { ...planItem, price: { ...planItem.price, metadata } },
            ],
          },
        } as Stripe.Response<Stripe.Subscription>;
        vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);
        vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(object);

        await handleStripeEvent({
          type: "customer.subscription.updated",
          data: { object },
        });

        await expect(
          Subscription.query().findOne({ stripeSubscriptionId: object.id }),
        ).resolves.toMatchObject({
          includedScreenshots: null,
          additionalScreenshotPrice: null,
          includedTestMinutes: included,
          additionalTestMinutePrice: 0.0015,
        });
      },
    );

    it("ends the past due notification with the amount due", async () => {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);
      const retrieve = vi
        .spyOn(stripe.subscriptions, "retrieve")
        .mockResolvedValue(
          PAST_DUE_SUBSCRIPTION as Stripe.Response<Stripe.Subscription>,
        );

      await handleStripeEvent({
        type: "customer.subscription.updated",
        data: PAST_DUE_SUBSCRIPTION_EVENT_DATA,
      });

      expect(retrieve).toHaveBeenCalledWith(PAST_DUE_SUBSCRIPTION.id, {
        expand: ["latest_invoice"],
      });
      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      const lines = send.mock.calls[0][0].content.split("\n");
      expect(lines[0]).toContain("Subscription status changed to *past_due*");
      expect(lines.at(-1)).toBe("💸 Amount due: $1,240.00");
    });

    it("still notifies a past due subscription when its invoice cannot be read", async () => {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);
      vi.spyOn(stripe.subscriptions, "retrieve")
        // The webhook reads the subscription...
        .mockResolvedValueOnce(
          PAST_DUE_SUBSCRIPTION as Stripe.Response<Stripe.Subscription>,
        )
        // ...then Stripe fails when the notification reads the invoice.
        .mockRejectedValueOnce(new Error("Stripe is unavailable"));

      await handleStripeEvent({
        type: "customer.subscription.updated",
        data: PAST_DUE_SUBSCRIPTION_EVENT_DATA,
      });

      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      const content = send.mock.calls[0][0].content;
      expect(content).toContain("Subscription status changed to *past_due*");
      expect(content).not.toContain("Amount due");
    });
  });

  describe("customer.subscription.deleted", () => {
    it("sends a discord notification with cancellation comment reason", async () => {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);

      await handleStripeEvent({
        type: "customer.subscription.deleted",
        data: CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data,
      });

      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      const content = send.mock.calls[0][0].content;
      expect(content).toContain("Subscription canceled");
      expect(content).toContain(
        "Reason: too_expensive: The price jump was too sporadic.",
      );
    });

    it("keeps when and why the subscription ended", async () => {
      vi.spyOn(discord, "notifyDiscord").mockResolvedValue(undefined);

      await handleStripeEvent({
        type: "customer.subscription.deleted",
        data: CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data,
      });

      const subscription = await Subscription.query()
        .findOne({
          stripeSubscriptionId:
            CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data.object.id,
        })
        .throwIfNotFound();
      // Stopped on the spot: no earlier update had stated an end date.
      invariant(subscription.endDate, "the end date was not kept");
      expect(new Date(subscription.endDate).getTime()).toBe(1748458766 * 1000);
      expect(subscription).toMatchObject({
        status: "canceled",
        cancellationReason: "cancellation_requested",
        cancellationFeedback: "too_expensive",
        cancellationComment: "The price jump was too sporadic.",
      });
    });
  });

  describe("customer.subscription.deleted during a trial", () => {
    const TRIAL_END = 1748458766;

    async function deleteTrialingSubscription(
      overrides: Partial<Stripe.Subscription>,
    ) {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);
      await Subscription.query().patch({ status: "trialing" }).where({
        stripeSubscriptionId: CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data.object.id,
      });

      await handleStripeEvent({
        type: "customer.subscription.deleted",
        data: {
          object: {
            ...CANCEL_SUBSCRIPTION_EVENT_PAYLOAD.data.object,
            cancellation_details: {
              comment: null,
              feedback: null,
              reason: "cancellation_requested",
            },
            trial_end: TRIAL_END,
            ...overrides,
          },
        } as Stripe.CustomerSubscriptionDeletedEvent.Data,
      });

      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      return send.mock.calls[0][0].content;
    }

    it("announces a trial that reached its end as ended, not canceled", async () => {
      const content = await deleteTrialingSubscription({
        ended_at: TRIAL_END,
        cancel_at: null,
      });
      expect(content).toContain("Trial expired");
      expect(content).not.toContain("canceled");
    });

    it("announces a trial the team ended early as canceled", async () => {
      const content = await deleteTrialingSubscription({
        ended_at: TRIAL_END - 3 * 24 * 60 * 60,
        cancel_at: null,
      });
      expect(content).toContain("Trial canceled by the team");
    });

    it("announces a trial the team scheduled to cancel at its end as canceled", async () => {
      const content = await deleteTrialingSubscription({
        ended_at: TRIAL_END,
        cancel_at: TRIAL_END,
      });
      expect(content).toContain("Trial canceled by the team");
    });
  });

  describe("payment_method.attached", () => {
    it("notifies when a trialing team adds its payment method", async () => {
      const send = vi
        .spyOn(discord, "notifyDiscord")
        .mockResolvedValue(undefined);
      mockSubscriptionList([TRIALING_SUBSCRIPTION_WITH_PAYMENT_METHOD]);

      const plan = await Plan.query()
        .findOne({ stripeProductId: STRIPE_PRODUCT_ID })
        .throwIfNotFound();
      const [user, account] = await Promise.all([
        factory.User.create(),
        // No name: the notification must fall back to the slug, never "null".
        factory.TeamAccount.create({
          name: null,
          stripeCustomerId: TRIALING_CUSTOMER_ID,
        }),
      ]);
      await factory.Subscription.create({
        accountId: account.id,
        subscriberId: user.id,
        planId: plan.id,
        provider: "stripe",
        stripeSubscriptionId: TRIALING_SUBSCRIPTION_ID,
        status: "trialing",
        paymentMethodFilled: false,
      });

      await handleStripeEvent({
        type: "payment_method.attached",
        data: {
          object: { customer: TRIALING_CUSTOMER_ID },
        } as unknown as Stripe.PaymentMethodAttachedEvent.Data,
      });

      expect(send).toHaveBeenCalledOnce();
      if (send.mock.calls[0] === undefined) {
        throw new Error("Expected notifyDiscord to be called with arguments");
      }
      const content = send.mock.calls[0][0].content;
      expect(content).toContain("Payment method added during trial");
      expect(content).not.toContain("null");
      expect(content).toContain(account.slug);
    });
  });

  describe("customer.updated", () => {
    const pendingTaxSubscription = {
      ...TRIALING_SUBSCRIPTION_WITH_PAYMENT_METHOD,
      id: "sub_pending_tax_test",
      metadata: { automaticTaxPending: "true" },
    } as unknown as Stripe.Subscription;

    const customerUpdated = () =>
      handleStripeEvent({
        type: "customer.updated",
        data: {
          object: { id: TRIALING_CUSTOMER_ID },
          previous_attributes: { address: null },
        } as unknown as Stripe.CustomerUpdatedEvent.Data,
      });

    it("turns tax on for the subscriptions created without it, and only those", async () => {
      mockSubscriptionList([
        // This one predates Stripe Tax: it is left for the Dashboard.
        TRIALING_SUBSCRIPTION_WITH_PAYMENT_METHOD,
        pendingTaxSubscription,
      ]);
      const update = vi
        .spyOn(stripe.subscriptions, "update")
        .mockResolvedValue(
          pendingTaxSubscription as Stripe.Response<Stripe.Subscription>,
        );

      await customerUpdated();

      expect(update).toHaveBeenCalledExactlyOnceWith("sub_pending_tax_test", {
        automatic_tax: { enabled: true },
        metadata: { automaticTaxPending: "" },
      });
    });

    it("keeps the subscription flagged while Stripe still can't locate the customer", async () => {
      mockSubscriptionList([pendingTaxSubscription]);
      vi.spyOn(stripe.subscriptions, "update").mockRejectedValue(
        Object.assign(new Error("The customer's location isn't recognized."), {
          code: "customer_tax_location_invalid",
        }),
      );

      await expect(customerUpdated()).resolves.toBeUndefined();
    });
  });
});
