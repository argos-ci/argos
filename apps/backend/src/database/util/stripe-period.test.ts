import { describe, expect, it } from "vitest";

import type { SubscriptionInterval } from "../models/Subscription";
import { getStripePeriodStart } from "./stripe-period";

describe("getStripePeriodStart", () => {
  it.each<{
    name: string;
    interval?: SubscriptionInterval;
    period: { start: string; end: string };
    now: string;
    starts: string[];
  }>([
    {
      name: "holds until the end of a period opened after a shorter month",
      period: { start: "2027-02-28T12:00:00Z", end: "2027-03-31T12:00:00Z" },
      now: "2027-03-31T11:59:59Z",
      starts: [
        "2027-01-31T12:00:00Z",
        "2027-02-28T12:00:00Z",
        "2027-03-31T12:00:00Z",
        "2027-04-30T12:00:00Z",
      ],
    },
    {
      name: "opens the next period at the end, before the renewal is synced",
      period: { start: "2027-02-28T12:00:00Z", end: "2027-03-31T12:00:00Z" },
      now: "2027-03-31T12:00:00Z",
      starts: [
        "2027-02-28T12:00:00Z",
        "2027-03-31T12:00:00Z",
        "2027-04-30T12:00:00Z",
        "2027-05-31T12:00:00Z",
      ],
    },
    {
      name: "ends on the last day of a shorter month",
      period: { start: "2027-01-30T08:00:00Z", end: "2027-02-28T08:00:00Z" },
      now: "2027-02-10T00:00:00Z",
      starts: [
        "2026-12-30T08:00:00Z",
        "2027-01-30T08:00:00Z",
        "2027-02-28T08:00:00Z",
        "2027-03-30T08:00:00Z",
      ],
    },
    {
      name: "renews on the 28th when that is the billing day",
      period: { start: "2027-02-28T08:00:00Z", end: "2027-03-28T08:00:00Z" },
      now: "2027-03-10T00:00:00Z",
      starts: [
        "2027-01-28T08:00:00Z",
        "2027-02-28T08:00:00Z",
        "2027-03-28T08:00:00Z",
        "2027-04-28T08:00:00Z",
      ],
    },
    {
      name: "renews from the end of a first period cut short",
      period: { start: "2027-01-15T08:00:00Z", end: "2027-02-01T00:00:00Z" },
      now: "2027-02-10T00:00:00Z",
      starts: [
        "2027-01-15T08:00:00Z",
        "2027-02-01T00:00:00Z",
        "2027-03-01T00:00:00Z",
        "2027-04-01T00:00:00Z",
      ],
    },
    {
      name: "holds until the end when it renews later in the day",
      period: { start: "2027-05-10T09:00:00Z", end: "2027-06-10T09:45:00Z" },
      now: "2027-06-10T09:30:00Z",
      starts: [
        "2027-04-10T09:00:00Z",
        "2027-05-10T09:00:00Z",
        "2027-06-10T09:45:00Z",
        "2027-07-10T09:45:00Z",
      ],
    },
    {
      name: "does not slip a day into a leap year",
      interval: "year",
      period: { start: "2027-06-10T09:00:00Z", end: "2028-06-10T09:00:00Z" },
      now: "2028-06-10T08:00:00Z",
      starts: [
        "2026-06-10T09:00:00Z",
        "2027-06-10T09:00:00Z",
        "2028-06-10T09:00:00Z",
        "2029-06-10T09:00:00Z",
      ],
    },
    {
      name: "resets every month of a two-month trial, then renews from its end",
      period: { start: "2026-12-01T09:00:00Z", end: "2027-01-31T09:00:00Z" },
      now: "2027-01-02T00:00:00Z",
      starts: [
        "2026-12-01T09:00:00Z",
        "2027-01-01T09:00:00Z",
        "2027-01-31T09:00:00Z",
        "2027-02-28T09:00:00Z",
      ],
    },
    {
      name: "resets on the last day of the months of a two-month trial",
      period: { start: "2026-11-30T09:00:00Z", end: "2027-01-31T09:00:00Z" },
      now: "2026-12-30T12:00:00Z",
      starts: [
        "2026-10-31T09:00:00Z",
        "2026-11-30T09:00:00Z",
        "2026-12-31T09:00:00Z",
        "2027-01-31T09:00:00Z",
      ],
    },
    {
      name: "resets a monthly quota billed yearly on the 31st every month",
      period: { start: "2026-05-31T09:00:00Z", end: "2027-05-31T09:00:00Z" },
      now: "2027-03-30T00:00:00Z",
      starts: [
        "2027-01-31T09:00:00Z",
        "2027-02-28T09:00:00Z",
        "2027-03-31T09:00:00Z",
        "2027-04-30T09:00:00Z",
      ],
    },
  ])("$name", ({ interval = "month", period, now, starts }) => {
    expect(
      [-1, 0, 1, 2].map((offset) =>
        getStripePeriodStart({
          period: { start: new Date(period.start), end: new Date(period.end) },
          interval,
          now: new Date(now),
          offset,
        }),
      ),
    ).toEqual(starts.map((date) => new Date(date)));
  });
});
