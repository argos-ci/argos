import { addUTCMonths, getDaysInUTCMonth } from "@/util/utc-month";

import type { SubscriptionInterval } from "../models/Subscription";

const INTERVAL_MONTHS = {
  month: 1,
  year: 12,
} satisfies Record<SubscriptionInterval, number>;

/**
 * How far past its last `interval` a period can run. A subscription can renew
 * at another time of day than its period opened at, once its billing date was
 * moved.
 */
const RENEWAL_TIME_TOLERANCE = 24 * 60 * 60 * 1000;

/**
 * Start of the `interval` that comes `offset` intervals after the one holding
 * `now`, from the billing period Stripe stated last. `now` is in that period,
 * or past it until the renewal is synced: the next one has opened at its end.
 *
 * A period can hold several intervals, the included screenshots resetting on
 * each: a two-month trial, or a monthly quota billed yearly.
 */
export function getStripePeriodStart(input: {
  period: { start: Date; end: Date };
  interval: SubscriptionInterval;
  now: Date;
  offset: number;
}): Date {
  const { period, now, offset } = input;
  const { start, end } = period;
  const months = INTERVAL_MONTHS[input.interval];
  const startDay = getRenewalDay(start, end);
  const endDay = getRenewalDay(end, start);
  const getStartInPeriod = (index: number) =>
    addUTCMonths(start, index * months, startDay);

  let intervalCount = 1;
  while (
    end.getTime() - getStartInPeriod(intervalCount).getTime() >=
    RENEWAL_TIME_TOLERANCE
  ) {
    intervalCount++;
  }

  // Index 0 opens the stated period, and `intervalCount` the one after it.
  const getStart = (index: number) =>
    index < intervalCount
      ? getStartInPeriod(index)
      : addUTCMonths(end, (index - intervalCount) * months, endDay);

  let current = 0;
  while (getStart(current + 1) <= now) {
    current++;
  }
  return getStart(current + offset);
}

/**
 * Day of the month a subscription renews on, read off one bound of a period.
 * The last day of a month can stand for a later day the month does not have,
 * which only the other bound tells: billed on the 31st, a subscription runs
 * from February 28 to March 31.
 */
function getRenewalDay(bound: Date, otherBound: Date): number {
  const day = bound.getUTCDate();
  return day === getDaysInUTCMonth(bound)
    ? Math.max(day, otherBound.getUTCDate())
    : day;
}
