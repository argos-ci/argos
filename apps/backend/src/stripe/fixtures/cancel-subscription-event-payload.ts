import Stripe from "stripe";

export const STRIPE_PRODUCT_ID = "prod_cancel_subscription_test";

const subscriptionItem = {
  id: "si_cancel_subscription_test",
  object: "subscription_item",
  current_period_start: 1748458766,
  current_period_end: 1751137166,
  price: {
    id: "price_cancel_subscription_test",
    object: "price",
    billing_scheme: "per_unit",
    currency: "usd",
    metadata: {},
    product: STRIPE_PRODUCT_ID,
    tiers_mode: null,
  },
};

const subscription = {
  id: "sub_1RTpCFHOD9RpIFZd45QUqg5c",
  object: "subscription",
  status: "canceled",
  customer: "cus_PRPaBZyCzhbTxA",
  default_payment_method: "pm_cancel_subscription_test",
  currency: "usd",
  created: 1748458766,
  metadata: {},
  automatic_tax: { enabled: false, disabled_reason: null, liability: null },
  cancel_at: null,
  ended_at: 1748458766,
  trial_end: null,
  items: {
    object: "list",
    data: [subscriptionItem],
    has_more: false,
    url: "",
  },
  cancellation_details: {
    comment: "The price jump was too sporadic.",
    feedback: "too_expensive",
    reason: "cancellation_requested",
  },
} as unknown as Stripe.Subscription;

const cancellationFeedbackUpdatedSubscription = {
  ...subscription,
  status: "active",
  cancel_at: 1751050766,
  ended_at: null,
  cancellation_details: {
    comment: null,
    feedback: "too_expensive",
    reason: "cancellation_requested",
  },
} as unknown as Stripe.Subscription;

/**
 * What Stripe answers once a cancellation has been scheduled: the subscription
 * is still active and now carries the date it will stop on. That date is kept
 * ahead of now, because a row synced from a past one reads as an expired
 * subscription and drops out of the account's active plan.
 */
export const CANCEL_SCHEDULED_SUBSCRIPTION = {
  ...cancellationFeedbackUpdatedSubscription,
  cancel_at: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
} as unknown as Stripe.Subscription;

/** What Stripe answers once a scheduled cancellation has been called off. */
export const CANCEL_RESUMED_SUBSCRIPTION = {
  ...cancellationFeedbackUpdatedSubscription,
  cancel_at: null,
} as unknown as Stripe.Subscription;

export const TRIALING_CUSTOMER_ID = "cus_trialing_test";
export const TRIALING_SUBSCRIPTION_ID = "sub_trialing_test";

/**
 * A trialing subscription that now has a payment method attached: the trial is
 * still running, but it will convert to paid instead of being canceled.
 */
export const TRIALING_SUBSCRIPTION_WITH_PAYMENT_METHOD = {
  ...subscription,
  id: TRIALING_SUBSCRIPTION_ID,
  status: "trialing",
  customer: TRIALING_CUSTOMER_ID,
  default_payment_method: "pm_trialing_test",
  cancel_at: null,
  ended_at: null,
  trial_end: 1900000000,
} as unknown as Stripe.Subscription;

export const CANCEL_SUBSCRIPTION_EVENT_PAYLOAD = {
  id: "evt_test",
  object: "event",
  type: "customer.subscription.deleted",
  data: {
    object: subscription,
  },
};

const cancellationFeedbackUpdatedEventData = {
  object: cancellationFeedbackUpdatedSubscription,
  previous_attributes: {
    cancellation_details: {
      feedback: null,
    },
  },
} as unknown as Stripe.CustomerSubscriptionUpdatedEvent.Data;

export const CANCELLATION_FEEDBACK_UPDATED_SUBSCRIPTION_EVENT_PAYLOAD = {
  id: "evt_test_cancellation_feedback_updated",
  object: "event",
  type: "customer.subscription.updated",
  data: cancellationFeedbackUpdatedEventData,
};

/**
 * A renewal whose payment failed: the subscription is past due and its latest
 * invoice, expanded the way the notification reads it, is the one left unpaid.
 */
export const PAST_DUE_SUBSCRIPTION = {
  ...subscription,
  status: "past_due",
  ended_at: null,
  cancellation_details: { comment: null, feedback: null, reason: null },
  latest_invoice: {
    id: "in_past_due_test",
    object: "invoice",
    amount_remaining: 124000,
    currency: "usd",
  },
} as unknown as Stripe.Subscription;

export const PAST_DUE_SUBSCRIPTION_EVENT_DATA = {
  object: PAST_DUE_SUBSCRIPTION,
  previous_attributes: { status: "active" },
} as unknown as Stripe.CustomerSubscriptionUpdatedEvent.Data;
