import { describe, expect, it } from "vitest";

import type { StripeInvoiceLine } from "@/database/models";

import {
  getCoveredMonths,
  readRevenueEntries,
  type RevenueInvoice,
} from "./revenue-lines";

let sequence = 0;

/** A line as the mirror keeps it, amounts in cents. */
function line(
  amount: number,
  options: {
    interval: StripeInvoiceLine["interval"];
    usageType?: StripeInvoiceLine["usageType"];
    flatFee?: boolean;
    from: string;
    to: string;
    proration?: boolean;
  },
): StripeInvoiceLine {
  return {
    amount,
    periodStart: new Date(options.from).toISOString(),
    periodEnd: new Date(options.to).toISOString(),
    interval: options.interval,
    usageType:
      options.usageType ?? (options.interval === null ? null : "licensed"),
    flatFee: options.flatFee ?? false,
    proration: options.proration ?? false,
  };
}

/** A one-off stamped with the day it was raised, as sales invoices are. */
function stampedOneOff(amount: number, on: string): StripeInvoiceLine {
  return line(amount, { interval: null, from: on, to: on });
}

function invoice(
  customer: string,
  finalizedAt: string,
  lines: StripeInvoiceLine[],
  options: { credited?: number } = {},
): RevenueInvoice {
  sequence += 1;
  return {
    stripeInvoiceId: `in_${sequence}`,
    stripeCustomerId: customer,
    status: "paid",
    currency: "eur",
    finalizedAt: new Date(finalizedAt).toISOString(),
    creditedAmountExcludingTax: options.credited ?? 0,
    lines,
  };
}

function day(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * The entries in a shape a test can read at a glance: a yearly entry states
 * its term only when it is not the stretch it is spread over.
 */
function describeEntries(invoices: RevenueInvoice[]) {
  return readRevenueEntries(invoices).map((entry) =>
    entry.kind === "yearly"
      ? {
          kind: entry.kind,
          amount: entry.amount,
          from: day(entry.coverage.start),
          to: day(entry.coverage.end),
          ...(entry.term.start === entry.coverage.start &&
          entry.term.end === entry.coverage.end
            ? {}
            : { term: `${day(entry.term.start)} to ${day(entry.term.end)}` }),
        }
      : {
          kind: entry.kind,
          amount: entry.amount,
          at: day(entry.at),
        },
  );
}

describe("readRevenueEntries", () => {
  it("spreads an upsell from its day to the end of its term", () => {
    // A yearly plan renewed in May, then an upsell raised by hand in November
    // and stamped with that day. It counts from November to the end of the
    // term, so the months already reported keep their figures, and still
    // belongs to the contract year: the contract reads as its total over
    // twelve.
    const entries = describeEntries([
      invoice("cus_initech", "2026-05-23T10:00:00Z", [
        line(4_800_000, {
          interval: "year",
          from: "2026-05-23",
          to: "2027-05-23",
        }),
      ]),
      invoice("cus_initech", "2026-11-02T10:00:00Z", [
        stampedOneOff(1_200_000, "2026-11-02"),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: 48_000, from: "2026-05-23", to: "2027-05-23" },
      {
        kind: "yearly",
        amount: 12_000,
        from: "2026-11-02",
        to: "2027-05-23",
        term: "2026-05-23 to 2027-05-23",
      },
    ]);
    const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
    expect(
      total /
        getCoveredMonths({
          start: Date.parse("2026-05-23"),
          end: Date.parse("2027-05-23"),
        }),
    ).toBe(5_000);
  });

  it("files a year's overage at its renewal and an upsell over the term", () => {
    // The old subscription bills the year that just closed in arrears, on a
    // yearly metered price: the usage is overage, in the month it was
    // invoiced. The new term is a yearly plan for a set quantity, and the
    // upsell raised in October belongs to that term, not to the year after
    // October: it counts from October to the term's end.
    const entries = describeEntries([
      invoice("cus_hooli", "2026-01-03T09:00:00Z", [
        line(1_500_000, {
          interval: "year",
          usageType: "metered",
          from: "2025-01-02",
          to: "2026-01-02",
        }),
      ]),
      invoice("cus_hooli", "2026-01-28T09:00:00Z", [
        line(1_500_000, {
          interval: "year",
          from: "2026-01-02",
          to: "2027-01-02",
        }),
      ]),
      invoice("cus_hooli", "2026-10-20T09:00:00Z", [
        stampedOneOff(600_000, "2026-10-20"),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "annualOverage", amount: 15_000, at: "2026-01-03" },
      { kind: "yearly", amount: 15_000, from: "2026-01-02", to: "2027-01-02" },
      {
        kind: "yearly",
        amount: 6_000,
        from: "2026-10-20",
        to: "2027-01-02",
        term: "2026-01-02 to 2027-01-02",
      },
    ]);
  });

  it("files a metered yearly line as overage, beside the plan it renews", () => {
    // One renewal invoice carrying the new year's plan and the overage of the
    // year before: the two lines go to two different places.
    const entries = describeEntries([
      invoice("cus_umbrella", "2026-03-10T09:00:00Z", [
        line(2_000_000, {
          interval: "year",
          from: "2026-03-10",
          to: "2027-03-10",
        }),
        line(350_000, {
          interval: "year",
          usageType: "metered",
          from: "2025-03-10",
          to: "2026-03-10",
        }),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: 20_000, from: "2026-03-10", to: "2027-03-10" },
      { kind: "annualOverage", amount: 3_500, at: "2026-03-10" },
    ]);
  });

  it("takes a credit note off the month its invoice was raised in", () => {
    // A monthly bill credited after the fact: the credit comes off that bill,
    // in its own month, spread over its lines by amount.
    const entries = describeEntries([
      invoice(
        "cus_vandelay",
        "2026-09-04T09:00:00Z",
        [
          line(3_000_000, {
            interval: "month",
            from: "2026-08-04",
            to: "2026-09-04",
          }),
          line(1_000_000, {
            interval: "month",
            usageType: "metered",
            from: "2026-08-04",
            to: "2026-09-04",
          }),
        ],
        { credited: 2_000_000 },
      ),
    ]);

    expect(entries).toEqual([
      { kind: "monthly", amount: 15_000, at: "2026-09-04" },
      { kind: "monthly", amount: 5_000, at: "2026-09-04" },
    ]);
  });

  it("spreads a usage price's flat fee over the year it closes", () => {
    // Billed in arrears, a graduated price states the year's flat fee on a
    // line of its own, beside a line per tier of usage. The fee is the
    // contract of the year that closed; only the usage past it is overage.
    const entries = describeEntries([
      invoice("cus_stark", "2026-01-05T09:00:00Z", [
        line(0, {
          interval: "year",
          usageType: "metered",
          from: "2025-01-05",
          to: "2026-01-05",
        }),
        line(1_000_000, {
          interval: "year",
          usageType: "metered",
          flatFee: true,
          from: "2025-01-05",
          to: "2026-01-05",
        }),
        line(300_000, {
          interval: "year",
          usageType: "metered",
          from: "2025-01-05",
          to: "2026-01-05",
        }),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "annualOverage", amount: 0, at: "2026-01-05" },
      { kind: "yearly", amount: 10_000, from: "2025-01-05", to: "2026-01-05" },
      { kind: "annualOverage", amount: 3_000, at: "2026-01-05" },
    ]);
  });

  it("reads a contract invoiced by hand as a year from when it took effect", () => {
    // No yearly plan in Stripe: the year before was billed in arrears as the
    // flat fee of a metered price, and this year's contract is a one-off
    // stamped with its day. The customer is billed by the year, so it is a
    // contract.
    const entries = describeEntries([
      invoice("cus_globex", "2026-01-24T09:00:00Z", [
        line(1_000_000, {
          interval: "year",
          usageType: "metered",
          flatFee: true,
          from: "2025-01-13",
          to: "2026-01-13",
        }),
      ]),
      invoice("cus_globex", "2026-02-11T09:00:00Z", [
        stampedOneOff(1_100_000, "2026-02-11"),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: 10_000, from: "2025-01-13", to: "2026-01-13" },
      { kind: "yearly", amount: 11_000, from: "2026-02-11", to: "2027-02-11" },
    ]);
  });

  it("keeps a one-off stating a year of its own on that year", () => {
    const entries = describeEntries([
      invoice("cus_soylent", "2026-07-13T09:00:00Z", [
        line(900_000, { interval: null, from: "2026-06-09", to: "2027-06-09" }),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: 9_000, from: "2026-06-09", to: "2027-06-09" },
    ]);
  });

  it("spreads a one-off sold as a block over the months it states", () => {
    // Off any term Stripe knows of, a one-off covering months is paid for
    // those months, not a bill of the month it was raised in.
    const entries = describeEntries([
      invoice("cus_wonka", "2026-06-09T09:00:00Z", [
        line(1_500_000, {
          interval: null,
          from: "2026-06-08",
          to: "2026-10-31",
        }),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: 15_000, from: "2026-06-08", to: "2026-10-31" },
    ]);
  });

  it("reads a monthly team's one-off as a monthly bill", () => {
    const entries = describeEntries([
      invoice("cus_tyrell", "2026-04-02T09:00:00Z", [
        line(50_000, {
          interval: "month",
          from: "2026-03-02",
          to: "2026-04-02",
        }),
      ]),
      invoice("cus_tyrell", "2026-04-15T09:00:00Z", [
        stampedOneOff(20_000, "2026-04-15"),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "monthly", amount: 500, at: "2026-04-02" },
      { kind: "monthly", amount: 200, at: "2026-04-15" },
    ]);
  });

  it("spreads a yearly proration over the rest of the term it prorates", () => {
    const entries = describeEntries([
      invoice("cus_cyberdyne", "2026-08-01T09:00:00Z", [
        line(-200_000, {
          interval: "year",
          from: "2026-08-01",
          to: "2027-01-01",
          proration: true,
        }),
        line(500_000, {
          interval: "year",
          from: "2026-08-01",
          to: "2027-01-01",
          proration: true,
        }),
      ]),
    ]);

    expect(entries).toEqual([
      { kind: "yearly", amount: -2_000, from: "2026-08-01", to: "2027-01-01" },
      { kind: "yearly", amount: 5_000, from: "2026-08-01", to: "2027-01-01" },
    ]);
  });
});

describe("getCoveredMonths", () => {
  const months = (from: string, to: string) =>
    getCoveredMonths({ start: Date.parse(from), end: Date.parse(to) });

  it("counts a year as twelve months, whatever its length", () => {
    expect(months("2026-05-23", "2027-05-23")).toBe(12);
    expect(months("2027-05-23", "2028-05-23")).toBe(12);
  });

  it("counts the days past the last whole month as a share of it", () => {
    expect(months("2026-01-01", "2026-01-16T12:00:00Z")).toBe(0.5);
    expect(months("2026-03-01", "2026-04-16")).toBe(1.5);
  });

  it("ends a month on the last day of a month too short for its day", () => {
    expect(months("2026-01-31", "2026-02-28")).toBe(1);
  });
});
