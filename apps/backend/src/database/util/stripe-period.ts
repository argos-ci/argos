import { addUTCMonths, getDaysInUTCMonth } from "@/util/utc-month";

import type { SubscriptionInterval } from "../models/Subscription";

const INTERVAL_MONTHS = {
  month: 1,
  year: 12,
} satisfies Record<SubscriptionInterval, number>;

/**
 * How far past `interval` a period can run. A subscription can renew at another
 * time of day than its period opened at, once its billing date was moved.
 */
const RENEWAL_TIME_TOLERANCE = 24 * 60 * 60 * 1000;

/**
 * Start of the billing period `offset` periods after the one holding `now`,
 * from the period Stripe stated last, which `now` is in or past. Past its end,
 * which happens until the renewal is synced, the next one has opened.
 *
 * Null when that period is longer than `interval`, the one the included
 * screenshots reset on: a two-month trial, or a monthly quota billed yearly.
 */
export function getStripePeriodStart(input: {
  period: { start: Date; end: Date };
  interval: SubscriptionInterval;
  now: Date;
  offset: number;
}): Date | null {
  const { period, now, offset } = input;
  const { start, end } = period;
  const months = INTERVAL_MONTHS[input.interval];
  const startDay = getRenewalDay(start, end);
  const intervalEnd = addUTCMonths(start, months, startDay);
  if (end.getTime() - intervalEnd.getTime() >= RENEWAL_TIME_TOLERANCE) {
    return null;
  }

  const endDay = getRenewalDay(end, start);
  // Index 0 is the stated period, 1 the one that opens at its end.
  const getStart = (index: number) =>
    index > 0
      ? addUTCMonths(end, (index - 1) * months, endDay)
      : addUTCMonths(start, index * months, startDay);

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
