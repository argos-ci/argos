import type { StripeInvoiceLine } from "@/database/models";

/**
 * A stretch at least this long is a year's term.
 *
 * Under a full year on purpose: a term raised a few weeks late, or a line
 * Stripe stamped a day short, still has to read as the contract.
 */
const TERM_MS = 300 * 24 * 3600 * 1000;

/**
 * How long after a yearly line's period a customer still reads as billed by
 * the year.
 *
 * A contract billed in arrears, or renewed by hand, is invoiced weeks after
 * the term it follows, and a one-off raised in between is part of the deal.
 */
const ANNUAL_GRACE_MS = 60 * 24 * 3600 * 1000;

/**
 * Above this, the period a one-off states is a stretch sold as a block, which
 * belongs to the months it pays for, rather than a month's bill: hand-raised
 * monthly bills cover about a month.
 */
const BLOCK_MS = 45 * 24 * 3600 * 1000;

/** The parts of a mirrored invoice its lines are read with. */
export type RevenueInvoice = {
  stripeInvoiceId: string;
  stripeCustomerId: string;
  status: string;
  currency: string;
  /** When it took effect, which files its monthly lines into a month. */
  finalizedAt: string;
  creditedAmountExcludingTax: number;
  lines: StripeInvoiceLine[];
};

type Stretch = { start: number; end: number };

/** What one line of an invoice contributes, and where it is reported. */
export type RevenueEntry<TInvoice extends RevenueInvoice = RevenueInvoice> = {
  invoice: TInvoice;
  /**
   * In the invoice's currency's main unit: ex-tax, net of discounts, and net
   * of the invoice's credit notes, which are spread over its lines by amount.
   */
  amount: number;
} & (
  | /** A month's bill, reported in the month the invoice took effect. */
    { kind: "monthly"; at: number }
  /**
   * What a year's usage ran past the quota, billed at the renewal: reported
   * in the month the invoice took effect, like a monthly bill.
   */
  | { kind: "annualOverage"; at: number }
  /**
   * A year's contract, spread day by day over `coverage`. `term` is the
   * contract year it belongs to: the same stretch, except for an upsell, which
   * pays from the day it was sold.
   */
  | { kind: "yearly"; coverage: Stretch; term: Stretch }
);

function getStretch(line: StripeInvoiceLine): Stretch {
  return {
    start: new Date(line.periodStart).getTime(),
    end: new Date(line.periodEnd).getTime(),
  };
}

/**
 * Whether a yearly line bills the contract itself: a set quantity, or the
 * flat fee a usage price charges for the year whatever was used. The rest of
 * a usage price is what the year ran past that.
 */
function billsContract(line: StripeInvoiceLine): boolean {
  return line.usageType !== "metered" || line.flatFee;
}

function isTerm(stretch: Stretch): boolean {
  return stretch.end - stretch.start >= TERM_MS;
}

/** A year from `start`, for a contract invoice that states none of its own. */
function yearFrom(start: number): Stretch {
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return { start, end: end.getTime() };
}

/**
 * The line's share of the invoice, once the credit notes are taken off.
 *
 * Spread over the lines by amount: a credit note is raised against the
 * invoice, and the share keeps each line's weight in it.
 */
function getCreditedAmounts(invoice: RevenueInvoice): number[] {
  const total = invoice.lines.reduce((sum, line) => sum + line.amount, 0);
  const credited =
    total > 0 ? Math.min(1, invoice.creditedAmountExcludingTax / total) : 0;
  // Stripe states amounts in the currency's minor unit.
  return invoice.lines.map((line) => (line.amount * (1 - credited)) / 100);
}

/**
 * Where each line of the invoices is reported, read from the lines' prices.
 *
 * - A price billed by the month is a monthly bill.
 * - A yearly price billing what was used is the overage of the year it
 *   closes, billed at the renewal. Its flat fee is that year's contract,
 *   billed in arrears, and is spread over the year it closes.
 * - A yearly price billing a set quantity is the contract, spread over the
 *   period Stripe states for the line, prorations included.
 * - A one-off is a monthly bill, unless the customer is billed by the year
 *   when it is raised: then it belongs to the contract. One raised with the
 *   invoice opening a term counts over that term. One sold on top of a
 *   running term (an upsell) counts from the day it was raised to the end of
 *   the term, whatever period it states: the periods on hand-made invoices
 *   are bookkeeping stamps more often than coverage, and spreading it back
 *   over months already reported would rewrite them. Off a term, one stating
 *   more than a month is a block sold for that stretch.
 *
 * Never from the customer's subscription today: an invoice is a fact of the
 * month it took effect in, and a team that converts or churns must not
 * rewrite what it was already sent.
 */
export function readRevenueEntries<TInvoice extends RevenueInvoice>(
  invoices: readonly TInvoice[],
): RevenueEntry<TInvoice>[] {
  const entries: RevenueEntry<TInvoice>[] = [];

  const byCustomer = Map.groupBy(
    invoices,
    (invoice) => invoice.stripeCustomerId,
  );
  for (const customerInvoices of byCustomer.values()) {
    const sorted = customerInvoices.toSorted(
      (a, b) =>
        new Date(a.finalizedAt).getTime() - new Date(b.finalizedAt).getTime(),
    );

    // The terms a one-off can be sold on top of: a yearly line billing the
    // contract, or a one-off stating a year of its own.
    const terms: Stretch[] = [];
    // What says the customer is billed by the year: any yearly line, the
    // terms above, and the years read off one-offs as they are reached.
    const annualStretches: Stretch[] = [];
    for (const invoice of sorted) {
      for (const line of invoice.lines) {
        const stretch = getStretch(line);
        if (line.interval === "year") {
          annualStretches.push(stretch);
          if (billsContract(line) && isTerm(stretch)) {
            terms.push(stretch);
          }
        } else if (line.interval === null && isTerm(stretch)) {
          annualStretches.push(stretch);
          terms.push(stretch);
        }
      }
    }

    for (const invoice of sorted) {
      const at = new Date(invoice.finalizedAt).getTime();
      const amounts = getCreditedAmounts(invoice);
      // The term an invoice opens itself, which the one-offs raised with it
      // are sold on top of, even when they are stamped the day before it.
      const ownTerm = invoice.lines
        .filter((line) => line.interval === "year" && billsContract(line))
        .map(getStretch)
        .find(isTerm);

      for (const [index, line] of invoice.lines.entries()) {
        const amount = amounts[index] ?? 0;
        const stretch = getStretch(line);

        if (line.interval === "year") {
          if (!billsContract(line)) {
            entries.push({ invoice, amount, kind: "annualOverage", at });
          } else {
            const coverage =
              stretch.end > stretch.start ? stretch : yearFrom(stretch.start);
            entries.push({
              invoice,
              amount,
              kind: "yearly",
              coverage,
              term: coverage,
            });
          }
          continue;
        }

        if (line.interval !== null) {
          entries.push({ invoice, amount, kind: "monthly", at });
          continue;
        }

        if (isTerm(stretch)) {
          entries.push({
            invoice,
            amount,
            kind: "yearly",
            coverage: stretch,
            term: stretch,
          });
          continue;
        }

        if (ownTerm) {
          entries.push({
            invoice,
            amount,
            kind: "yearly",
            coverage: ownTerm,
            term: ownTerm,
          });
          continue;
        }

        const term = terms
          .filter((term) => term.start <= at && at < term.end)
          .sort((a, b) => b.start - a.start)[0];
        if (term) {
          entries.push({
            invoice,
            amount,
            kind: "yearly",
            coverage: { start: at, end: term.end },
            term,
          });
          continue;
        }

        if (stretch.end - stretch.start > BLOCK_MS) {
          entries.push({
            invoice,
            amount,
            kind: "yearly",
            coverage: stretch,
            term: stretch,
          });
          continue;
        }

        const isAnnual = annualStretches.some(
          (annual) => annual.start <= at && at < annual.end + ANNUAL_GRACE_MS,
        );
        if (isAnnual) {
          // A contract invoiced by hand, with no term in Stripe to sit on: a
          // year from the day it took effect, which the next one-off of the
          // year then reads as a sign of the same contract.
          const coverage = yearFrom(at);
          annualStretches.push(coverage);
          entries.push({
            invoice,
            amount,
            kind: "yearly",
            coverage,
            term: coverage,
          });
          continue;
        }

        entries.push({ invoice, amount, kind: "monthly", at });
      }
    }
  }

  return entries;
}

/** `count` calendar months after `date`, on the last day of a month too short. */
function addUTCMonths(date: Date, count: number): Date {
  const result = new Date(date);
  result.setUTCMonth(date.getUTCMonth() + count);
  if (result.getUTCDate() !== date.getUTCDate()) {
    result.setUTCDate(0);
  }
  return result;
}

/**
 * How many months a stretch covers, by the calendar: May 23 to May 23 is
 * twelve, whatever the year's length, and the days past the last whole month
 * count as their share of the month they fall in.
 */
export function getCoveredMonths(stretch: Stretch): number {
  if (stretch.end <= stretch.start) {
    return 0;
  }
  const start = new Date(stretch.start);
  let months = 0;
  while (addUTCMonths(start, months + 1).getTime() <= stretch.end) {
    months += 1;
  }
  const from = addUTCMonths(start, months).getTime();
  const to = addUTCMonths(start, months + 1).getTime();
  return months + (stretch.end - from) / (to - from);
}
