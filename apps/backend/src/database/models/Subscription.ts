import { assertNever } from "@argos/util/assertNever";
import { addMonths } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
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
          periodEndDate: { type: ["string", "null"] },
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
   * End of the billing period that opened on `startDate`, as Stripe states it.
   *
   * Null on a GitHub subscription, and until the first sync since the column
   * existed.
   */
  periodEndDate!: string | null;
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
    const [lastResetDate] = this.getPeriodStarts(now, interval, 1);
    invariant(lastResetDate, "a period always has a start");
    return lastResetDate;
  }

  /**
   * Start of the billing period holding `now`, then the start of each period
   * before it, most recent first.
   *
   * Without a period stated by Stripe, the anniversary is read as the offset
   * `startDate` sits at inside its own interval, and that offset is applied to
   * each interval walked back — rather than counting periods down from
   * `startDate`, which is the *current* period start and moves forward at every
   * renewal.
   */
  getPeriodStarts(
    now: Date,
    interval: SubscriptionInterval,
    count: number,
  ): Date[] {
    const period = this.getStatedPeriod(now, interval);
    if (period) {
      return Array.from({ length: count }, (_, index) =>
        getStartBefore(period, interval, index),
      );
    }

    const currentIndex = this.getCurrentPeriodIndex(now, interval);

    return Array.from({ length: count }, (_, index) =>
      this.getResetDateAt(now, interval, currentIndex + index),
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
    const period = this.getStatedPeriod(now, interval);
    if (period) {
      return period.end;
    }

    // One interval past the current period's own start, walked with the same
    // anniversary rule — so a period that opened on the 31st still ends where
    // the next one opens in a 30-day month.
    return this.getResetDateAt(
      now,
      interval,
      this.getCurrentPeriodIndex(now, interval) - 1,
    );
  }

  /**
   * The billing period holding `now`, from the bounds Stripe states. Usage is
   * reported as a running total and Stripe bills the last one it gets, so a
   * period reset before Stripe closes it bills almost nothing.
   *
   * Null when Stripe states nothing usable: a GitHub subscription, a period
   * longer than `interval` (a yearly contract metered by month), or one that
   * ended too long ago to tell which period is running.
   */
  private getStatedPeriod(
    now: Date,
    interval: SubscriptionInterval,
  ): BillingPeriod | null {
    if (!this.periodEndDate) {
      return null;
    }
    const start = new Date(this.startDate);
    const end = new Date(this.periodEndDate);
    // Months are clamped to their last day, so February 28th to March 31st is
    // measured back from its end.
    if (
      start < addIntervals(end, interval, -1) &&
      end > addIntervals(start, interval, 1)
    ) {
      return null;
    }
    if (now < end) {
      return { start, end };
    }
    // Stripe opened the next period, and its webhook has not landed yet.
    const nextEnd = addIntervals(end, interval, 1);
    return now < nextEnd ? { start: end, end: nextEnd } : null;
  }

  /**
   * The anniversary `index` whole intervals back from the one holding `now`.
   * A negative index walks forward instead, which is what reads the next one.
   */
  getResetDateAt(now: Date, interval: SubscriptionInterval, index: number) {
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
  getCurrentPeriodIndex(now: Date, interval: SubscriptionInterval): number {
    return this.getResetDateAt(now, interval, 0).getTime() < now.getTime()
      ? 0
      : 1;
  }
}

type BillingPeriod = { start: Date; end: Date };

/**
 * Start of the period `index` whole intervals before `period`.
 *
 * Of two consecutive bounds, one can sit on the last day of a month too short
 * for the day billed on, but never both: the other one carries that day.
 */
function getStartBefore(
  period: BillingPeriod,
  interval: SubscriptionInterval,
  index: number,
): Date {
  const { start, end } = period;
  const startFromEnd = addIntervals(end, interval, -1);
  return startFromEnd.getTime() === start.getTime()
    ? addIntervals(end, interval, -1 - index)
    : addIntervals(start, interval, -index);
}

/** Adds calendar intervals, clamped to the last day of a shorter month. */
function addIntervals(
  date: Date,
  interval: SubscriptionInterval,
  count: number,
): Date {
  switch (interval) {
    case "month":
      return addMonths(date, count);
    case "year":
      return addMonths(date, count * 12);
    default:
      assertNever(interval);
  }
}

function getStartOf(date: Date, interval: SubscriptionInterval) {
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
function shiftIntervals(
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
