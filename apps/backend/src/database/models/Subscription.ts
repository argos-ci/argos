import { assertNever } from "@argos/util/assertNever";
import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { getStripePeriodStart } from "../util/stripe-period";
import { Account } from "./Account";
import { Plan } from "./Plan";

export type SubscriptionInterval = "month" | "year";

/** Stripe's `cancellation_details.reason` vocabulary. */
export const CANCELLATION_REASONS = [
  "cancellation_requested",
  "payment_failed",
  "payment_disputed",
] as const;

export type SubscriptionCancellationReason =
  (typeof CANCELLATION_REASONS)[number];

/** Stripe's `cancellation_details.feedback` vocabulary. */
export const CANCELLATION_FEEDBACKS = [
  "customer_service",
  "low_quality",
  "missing_features",
  "other",
  "switched_service",
  "too_complex",
  "too_expensive",
  "unused",
] as const;

export type SubscriptionCancellationFeedback =
  (typeof CANCELLATION_FEEDBACKS)[number];

/** The statuses of a subscription the account is still on. */
export const RUNNING_SUBSCRIPTION_STATUSES: Subscription["status"][] = [
  "active",
  "trialing",
  "past_due",
];

export class Subscription extends Model {
  static override tableName = "subscriptions";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: ["accountId", "planId", "provider", "startDate", "status"],
        properties: {
          planId: { type: ["string"] },
          provider: {
            type: ["string"],
            enum: ["github", "stripe"],
          },
          stripeSubscriptionId: { type: ["string", "null"] },
          accountId: { type: ["string"] },
          subscriberId: { type: ["string", "null"] },
          startDate: { type: ["string"] },
          currentPeriodEndDate: { type: ["string", "null"] },
          endDate: { type: ["string", "null"] },
          trialEndDate: { type: ["string", "null"] },
          paymentMethodFilled: { type: "boolean" },
          status: {
            type: ["string"],
            enum: [
              "active",
              "canceled",
              "trialing",
              "past_due",
              "incomplete",
              "unpaid",
              "incomplete_expired",
              "paused",
            ],
          },
          includedScreenshots: {
            anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }],
          },
          flatPrice: {
            anyOf: [{ type: "null" }, { type: "number", minimum: 0 }],
          },
          additionalScreenshotPrice: {
            anyOf: [{ type: "null" }, { type: "number", minimum: 0 }],
          },
          additionalStorybookScreenshotPrice: {
            anyOf: [{ type: "null" }, { type: "number", minimum: 0 }],
          },
          includedTestMinutes: {
            anyOf: [{ type: "null" }, { type: "integer", minimum: 0 }],
          },
          additionalTestMinutePrice: {
            anyOf: [{ type: "null" }, { type: "number", minimum: 0 }],
          },
          usageUpdatedAt: { type: ["string", "null"] },
          currency: {
            anyOf: [{ type: "null" }, { type: "string", enum: ["usd", "eur"] }],
          },
          canceledAt: { type: ["string", "null"] },
          cancellationReason: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...CANCELLATION_REASONS] },
            ],
          },
          cancellationFeedback: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...CANCELLATION_FEEDBACKS] },
            ],
          },
          cancellationComment: { type: ["string", "null"] },
        },
      },
    ],
  };

  planId!: string;
  provider!: "github" | "stripe";
  stripeSubscriptionId!: string | null;
  accountId!: string;
  subscriberId!: string | null;
  startDate!: string;
  /**
   * When the billing period opened at `startDate` ends, as Stripe states it.
   *
   * Null on a GitHub subscription, and on one not synced since the column
   * existed.
   */
  currentPeriodEndDate!: string | null;
  endDate!: string | null;
  trialEndDate!: string | null;
  paymentMethodFilled!: boolean;
  status!:
    | "active"
    | "canceled"
    | "trialing"
    | "past_due"
    | "incomplete"
    | "unpaid"
    | "incomplete_expired"
    | "paused";
  includedScreenshots!: number | null;
  /**
   * Recurring amount of the plan itself, per billing period and in `currency`.
   *
   * Null when the subscription has not been synced since the column existed, or
   * when there is no Stripe price to read it from — a GitHub subscription, or a
   * plan priced by tiers, which has no single unit amount.
   */
  flatPrice!: number | null;
  additionalScreenshotPrice!: number | null;
  additionalStorybookScreenshotPrice!: number | null;
  /** Null when Stripe states none: the plan's own number then applies. */
  includedTestMinutes!: number | null;
  /**
   * What a test minute costs past the included ones, in `currency`. Null on a
   * subscription that is never charged for them.
   */
  additionalTestMinutePrice!: number | null;
  usageUpdatedAt!: string | null;
  currency!: "usd" | "eur" | null;
  /**
   * When the cancellation was asked for, which on a cancellation scheduled for
   * the end of the period is long before `endDate`. Null when it never was, and
   * on rows the provider never stated it for.
   */
  canceledAt!: string | null;
  /** Why the provider ended it: asked to, or after payments failed. */
  cancellationReason!: SubscriptionCancellationReason | null;
  /** The answer picked in the cancellation survey. */
  cancellationFeedback!: SubscriptionCancellationFeedback | null;
  /** What came with that answer, in the subscriber's own words. */
  cancellationComment!: string | null;

  static override get relationMappings(): RelationMappings {
    return {
      account: {
        relation: Model.BelongsToOneRelation,
        modelClass: Account,
        join: {
          from: "subscriptions.accountId",
          to: "accounts.id",
        },
      },
      plan: {
        relation: Model.BelongsToOneRelation,
        modelClass: Plan,
        join: {
          from: "subscriptions.planId",
          to: "plans.id",
        },
      },
    };
  }

  account?: Account;
  plan?: Plan;

  getLastResetDate(now: Date, interval: SubscriptionInterval) {
    return this.getPeriodStart(now, interval, 0);
  }

  /**
   * Start of the billing period holding `now`, then the start of each period
   * before it, most recent first.
   */
  getPeriodStarts(
    now: Date,
    interval: SubscriptionInterval,
    count: number,
  ): Date[] {
    return Array.from({ length: count }, (_, index) =>
      this.getPeriodStart(now, interval, -index),
    );
  }

  /**
   * End of the billing period holding `now` — the moment the next one opens,
   * and the day the included quota resets on.
   *
   * The counterpart of `getPeriodStarts`, for the one period whose end cannot
   * be read off the period after it: the running one has none yet.
   */
  getPeriodEnd(now: Date, interval: SubscriptionInterval): Date {
    return this.getPeriodStart(now, interval, 1);
  }

  /**
   * Start of the period `offset` periods after the one holding `now`, or before
   * it when negative.
   *
   * `startDate` alone cannot tell when a period ends: a subscription billed on
   * the 31st renews on February 28, then on March 31, while the anniversary of
   * February 28 is March 28. Usage counted from there resets days before Stripe
   * invoices it, and the overage of the whole period is lost.
   */
  getPeriodStart(
    now: Date,
    interval: SubscriptionInterval,
    offset: number,
  ): Date {
    if (this.currentPeriodEndDate) {
      return getStripePeriodStart({
        period: {
          start: new Date(this.startDate),
          end: new Date(this.currentPeriodEndDate),
        },
        interval,
        now,
        offset,
      });
    }
    return this.getResetDateAt(
      now,
      interval,
      this.getCurrentPeriodIndex(now, interval) - offset,
    );
  }

  /**
   * The anniversary `index` whole intervals back from the one holding `now`.
   * A negative index walks forward instead, which is what reads the next one.
   *
   * The anniversary is the offset `startDate` sits at inside its own interval.
   * It only gives the periods of a subscription without the end Stripe states.
   */
  private getResetDateAt(
    now: Date,
    interval: SubscriptionInterval,
    index: number,
  ) {
    const startDate = new Date(this.startDate);
    const anniversaryOffset =
      startDate.getTime() - getStartOf(startDate, interval).getTime();
    const intervalStart = shiftIntervals(
      getStartOf(now, interval),
      interval,
      -index,
    );
    const nextIntervalStart = shiftIntervals(intervalStart, interval, 1);
    // A subscription that started on the 31st has no anniversary in a
    // 30-day month: it resets when the next interval opens.
    return new Date(
      Math.min(
        intervalStart.getTime() + anniversaryOffset,
        nextIntervalStart.getTime(),
      ),
    );
  }

  /**
   * Which anniversary the period holding `now` opened on: this interval's own
   * once it has passed, and the previous one until then.
   */
  private getCurrentPeriodIndex(
    now: Date,
    interval: SubscriptionInterval,
  ): number {
    return this.getResetDateAt(now, interval, 0).getTime() < now.getTime()
      ? 0
      : 1;
  }
}

export function getStartOf(date: Date, interval: SubscriptionInterval) {
  switch (interval) {
    case "month":
      return new Date(date.getFullYear(), date.getMonth(), 1);
    case "year":
      return new Date(date.getFullYear(), 0, 1);
    default:
      assertNever(interval);
  }
}

/** Moves a date sitting on an interval boundary by `count` whole intervals. */
export function shiftIntervals(
  date: Date,
  interval: SubscriptionInterval,
  count: number,
) {
  switch (interval) {
    case "month":
      return new Date(date.getFullYear(), date.getMonth() + count, 1);
    case "year":
      return new Date(date.getFullYear() + count, 0, 1);
    default:
      assertNever(interval);
  }
}
