import { invariant } from "@argos/util/invariant";
import type Stripe from "stripe";

import {
  StripeInvoice,
  StripeInvoiceSync,
  type StripeInvoiceLine,
} from "@/database/models";
import { redisLock } from "@/util/redis";

import { stripe, timestampToISOString } from "./index";

/**
 * The columns a conflicting upsert refreshes — everything but `createdAt`,
 * which records when the mirror first saw the invoice and must survive
 * updates.
 */
const MERGE_COLUMNS = [
  "updatedAt",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "stripeCreatedAt",
  "status",
  "billingReason",
  "currency",
  "total",
  "totalExcludingTax",
  "totalTaxesAmount",
  "creditedAmountExcludingTax",
  "refundedAmount",
  "periodStart",
  "periodEnd",
  "number",
  "hostedInvoiceUrl",
  "invoicePdfUrl",
  "lines",
  "finalizedAt",
  "eurRate",
];

/** How many rows a sweep writes per statement. */
const BATCH_SIZE = 100;

/**
 * How far before its window a sweep re-reads the invoices left unsettled.
 *
 * A year covers any collection worth chasing; past that an invoice still open
 * is one nobody expects to clear, and re-reading it nightly for ever buys
 * nothing.
 */
const UNSETTLED_LOOKBACK_MS = 365 * 24 * 3600 * 1000;

/** How a price bills, which is all a line needs to know of it. */
type PriceBilling = Pick<StripeInvoiceLine, "interval" | "usageType">;

/**
 * Prices already read, by ID. What a price bills on never changes once it is
 * created, so one read serves every invoice of a sweep, and the next.
 */
const priceBillings = new Map<string, Promise<PriceBilling>>();

function readPriceBilling(price: string | Stripe.Price): Promise<PriceBilling> {
  const fromPrice = (read: Stripe.Price): PriceBilling => ({
    interval: read.recurring?.interval ?? null,
    usageType: read.recurring?.usage_type ?? null,
  });
  if (typeof price !== "string") {
    return Promise.resolve(fromPrice(price));
  }
  let billing = priceBillings.get(price);
  if (!billing) {
    billing = stripe.prices.retrieve(price).then(fromPrice);
    // A failed read is not cached, so the next sweep tries again.
    billing.catch(() => priceBillings.delete(price));
    priceBillings.set(price, billing);
  }
  return billing;
}

/**
 * A line as the mirror keeps it: ex-tax and net of the discounts Stripe
 * allocated to it, with the price's billing beside it.
 *
 * The pre-tax credits include the discounts, and the billing credits drawn on
 * the line besides; the discounts alone are the fallback where Stripe lists
 * no pre-tax credit. Only an inclusive tax sits inside `amount`.
 */
async function readLine(
  line: Stripe.InvoiceLineItem,
): Promise<StripeInvoiceLine> {
  const credits = line.pretax_credit_amounts ?? line.discount_amounts ?? [];
  const inclusiveTaxes = (line.taxes ?? []).filter(
    (tax) => tax.tax_behavior === "inclusive",
  );
  const price = line.pricing?.price_details?.price;
  const billing: PriceBilling = price
    ? await readPriceBilling(price)
    : { interval: null, usageType: null };
  const parent = line.parent;

  return {
    amount:
      line.amount -
      credits.reduce((sum, credit) => sum + credit.amount, 0) -
      inclusiveTaxes.reduce((sum, tax) => sum + tax.amount, 0),
    periodStart: timestampToISOString(line.period.start),
    periodEnd: timestampToISOString(line.period.end),
    ...billing,
    // Stripe bills a tier's flat amount on a line of its own, the only kind
    // stating no unit amount.
    flatFee: line.pricing?.unit_amount_decimal === null,
    proration: Boolean(
      parent?.subscription_item_details?.proration ??
      parent?.invoice_item_details?.proration,
    ),
  };
}

/**
 * Every line of the invoice, and the longest stretch one of them covers.
 *
 * Paginated when the embedded page is not the whole list: Stripe embeds at
 * most ten lines in a payload, and the year-long line of a conversion invoice
 * can sit past them.
 */
async function resolveLines(invoice: Stripe.Invoice & { id: string }): Promise<{
  lines: StripeInvoiceLine[];
  period: { start: number; end: number } | null;
}> {
  const stripeLines: Stripe.InvoiceLineItem[] = [];
  if (invoice.lines.has_more) {
    for await (const line of stripe.invoices.listLineItems(invoice.id, {
      limit: 100,
    })) {
      stripeLines.push(line);
    }
  } else {
    stripeLines.push(...invoice.lines.data);
  }

  let period: { start: number; end: number } | null = null;
  for (const line of stripeLines) {
    if (
      !period ||
      line.period.end - line.period.start > period.end - period.start
    ) {
      period = line.period;
    }
  }

  return { lines: await Promise.all(stripeLines.map(readLine)), period };
}

/**
 * What the invoice's credit notes gave back, ex-tax.
 *
 * Read from the credit notes themselves rather than from the invoice's
 * pre/post_payment_credit_notes_amount rollups: those are tax-INCLUSIVE
 * totals, and subtracting them from the ex-tax base would take the credited
 * VAT off twice — a fully refunded taxed invoice would report negative.
 */
async function resolveCreditedAmount(
  invoice: Stripe.Invoice & { id: string },
): Promise<number> {
  if (
    invoice.pre_payment_credit_notes_amount +
      invoice.post_payment_credit_notes_amount ===
    0
  ) {
    return 0;
  }

  let credited = 0;
  for await (const creditNote of stripe.creditNotes.list({
    invoice: invoice.id,
    limit: 100,
  })) {
    if (creditNote.status === "void") {
      continue;
    }
    // The rare note stating no ex-tax total falls back to its tax-inclusive
    // one — conservative, and bounded by how rare it is.
    credited += creditNote.total_excluding_tax ?? creditNote.total;
  }
  return credited;
}

/**
 * The charge that settled a payment of the invoice. A legacy payment made
 * without a PaymentIntent surfaces the bare charge, which cannot be expanded
 * from the same path, so it is fetched on its own.
 */
async function resolvePaymentCharge(
  payment: Stripe.InvoicePayment.Payment,
): Promise<Stripe.Charge | null> {
  if (payment.payment_intent && typeof payment.payment_intent !== "string") {
    const charge = payment.payment_intent.latest_charge;
    invariant(typeof charge !== "string", "latest_charge was not expanded");
    return charge;
  }
  if (payment.charge) {
    return typeof payment.charge === "string"
      ? stripe.charges.retrieve(payment.charge)
      : payment.charge;
  }
  return null;
}

/**
 * What the invoice's payments gave back, tax included, and the rate Stripe
 * settled them into euros at.
 *
 * The refunds are read from the charges, not the credit notes: a refund made
 * from the payment leaves no credit note, and a credit note can go to the
 * customer balance instead of the card. Each charge is capped at what it paid
 * on this invoice, since one PaymentIntent can settle several.
 *
 * The rate is the euros the balance received over what the charges took, on
 * an invoice raised in another currency. Null when nothing was settled into
 * euros through Stripe: a payment recorded out of band moves no balance.
 */
async function resolvePayments(
  invoice: Stripe.Invoice & { id: string },
): Promise<{ refundedAmount: number; eurRate: number | null }> {
  if (invoice.amount_paid === 0) {
    return { refundedAmount: 0, eurRate: null };
  }

  const isForeign = invoice.currency !== "eur";
  let refundedAmount = 0;
  let charged = 0;
  let settled = 0;
  for await (const invoicePayment of stripe.invoicePayments.list({
    invoice: invoice.id,
    status: "paid",
    expand: ["data.payment.payment_intent.latest_charge"],
    limit: 100,
  })) {
    const charge = await resolvePaymentCharge(invoicePayment.payment);
    if (!charge) {
      continue;
    }
    refundedAmount += Math.min(
      charge.amount_refunded,
      invoicePayment.amount_paid ?? 0,
    );
    if (isForeign && charge.balance_transaction) {
      const balanceTransaction =
        typeof charge.balance_transaction === "string"
          ? await stripe.balanceTransactions.retrieve(
              charge.balance_transaction,
            )
          : charge.balance_transaction;
      if (balanceTransaction.currency === "eur" && charge.amount > 0) {
        charged += charge.amount;
        settled += balanceTransaction.amount;
      }
    }
  }
  return {
    refundedAmount,
    eurRate: charged > 0 ? settled / charged : null,
  };
}

/**
 * Re-read every invoice a PaymentIntent paid. A refund is an event on the
 * payment, never on the invoice, so this is how one reaches the mirror.
 */
export async function refreshStripeInvoicesPaidBy(
  paymentIntentId: string,
): Promise<void> {
  for await (const invoicePayment of stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    limit: 100,
  })) {
    const invoice = invoicePayment.invoice;
    await refreshStripeInvoice(
      typeof invoice === "string" ? invoice : invoice.id,
    );
  }
}

/**
 * What a Stripe invoice becomes in the mirror, or null for the ones not worth
 * a row: a draft is not an invoice yet — it changes freely and gets deleted —
 * and it will be mirrored when finalization makes it one.
 */
async function buildStripeInvoiceRow(invoice: Stripe.Invoice) {
  const customerId =
    typeof invoice.customer === "string"
      ? invoice.customer
      : invoice.customer?.id;
  const invoiceId = invoice.id;
  if (!invoiceId || !invoice.status || invoice.status === "draft") {
    return null;
  }
  if (!customerId) {
    return null;
  }

  const identified = Object.assign(invoice, { id: invoiceId });
  const subscription = invoice.parent?.subscription_details?.subscription;
  const [{ lines, period }, creditedAmountExcludingTax, payments] =
    await Promise.all([
      resolveLines(identified),
      resolveCreditedAmount(identified),
      resolvePayments(identified),
    ]);

  return {
    stripeInvoiceId: invoiceId,
    stripeCustomerId: customerId,
    stripeSubscriptionId:
      typeof subscription === "string"
        ? subscription
        : (subscription?.id ?? null),
    stripeCreatedAt: timestampToISOString(invoice.created),
    status: invoice.status,
    billingReason: invoice.billing_reason,
    currency: invoice.currency,
    total: invoice.total,
    totalExcludingTax: invoice.total_excluding_tax,
    totalTaxesAmount:
      invoice.total_taxes == null
        ? null
        : invoice.total_taxes.reduce((sum, tax) => sum + tax.amount, 0),
    creditedAmountExcludingTax,
    refundedAmount: payments.refundedAmount,
    periodStart: period ? timestampToISOString(period.start) : null,
    periodEnd: period ? timestampToISOString(period.end) : null,
    number: invoice.number,
    // Absent rather than null on an invoice Stripe has not finalized: the
    // hosted page and the PDF only exist once it is a document.
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
    invoicePdfUrl: invoice.invoice_pdf ?? null,
    lines,
    // A finalized invoice always states when; `effective_at` is the date it
    // was set to take effect on, the one its document is dated by.
    finalizedAt: timestampToISOString(
      invoice.effective_at ??
        invoice.status_transitions?.finalized_at ??
        invoice.created,
    ),
    eurRate: payments.eurRate,
  };
}

type StripeInvoiceRow = NonNullable<
  Awaited<ReturnType<typeof buildStripeInvoiceRow>>
>;

/**
 * Write invoices into the mirror, idempotently: webhooks arrive more than
 * once, and the reconciliation sweep re-reads what they already wrote.
 */
async function upsertStripeInvoiceRows(
  rows: StripeInvoiceRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await StripeInvoice.query()
    .insert(rows)
    .onConflict("stripeInvoiceId")
    .merge(MERGE_COLUMNS);
}

/**
 * Re-read one invoice from Stripe into the mirror.
 *
 * Always a fresh retrieve, never the webhook's payload: Stripe guarantees no
 * event ordering and retries deliveries for days, so a payload is a snapshot
 * of unknown age — writing it could regress a paid row to open.
 *
 * Under a lock on the invoice, because reading current state is only enough
 * while one reader runs at a time: two events delivered together would
 * otherwise read in one order and write in the other, and the older read
 * landing second would put the row back where it had already left.
 */
export async function refreshStripeInvoice(
  stripeInvoiceId: string,
): Promise<void> {
  await redisLock.acquire(["stripe-invoice", stripeInvoiceId], () =>
    readStripeInvoiceIntoMirror(stripeInvoiceId),
  );
}

async function readStripeInvoiceIntoMirror(
  stripeInvoiceId: string,
): Promise<void> {
  let invoice: Stripe.Invoice;
  try {
    invoice = await stripe.invoices.retrieve(stripeInvoiceId);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "resource_missing"
    ) {
      // Deleted between the signal and the read — only drafts can be.
      await deleteStripeInvoice(stripeInvoiceId);
      return;
    }
    throw error;
  }

  const row = await buildStripeInvoiceRow(invoice);
  if (row) {
    await upsertStripeInvoiceRows([row]);
  }
}

/** Forget an invoice Stripe deleted — only drafts can be, but be thorough. */
export async function deleteStripeInvoice(
  stripeInvoiceId: string,
): Promise<void> {
  await StripeInvoice.query().delete().where({ stripeInvoiceId });
}

/**
 * Re-read a window of invoices from Stripe into the mirror, and record having
 * done so.
 *
 * The safety net under the webhooks, in three passes: the invoices created in
 * the window; the invoices — however old — whose credit notes were issued in
 * the window; and the mirrored rows still in a non-terminal status from before
 * the window, which a missed webhook may have left behind (an open invoice
 * paid or voided late). The completed window is recorded, which is how the
 * revenue reader proves the months it reports were ever covered.
 *
 * Used both for the initial backfill (a deep window) and the recurring
 * reconciliation cron (a shallow one).
 */
export async function syncStripeInvoices(options: {
  since: Date;
}): Promise<number> {
  const gte = Math.floor(options.since.getTime() / 1000);
  const seen = new Set<string>();
  let count = 0;

  let batch: StripeInvoiceRow[] = [];
  const flush = async () => {
    await upsertStripeInvoiceRows(batch);
    count += batch.length;
    batch = [];
  };

  for await (const invoice of stripe.invoices.list({
    created: { gte },
    limit: 100,
  })) {
    const row = await buildStripeInvoiceRow(invoice);
    if (!row) {
      continue;
    }
    // A page Stripe hands over twice — a cursor resumed, a listing drifting
    // under us — would put one invoice in a batch twice, and Postgres refuses
    // to update the same row twice in one statement.
    if (seen.has(row.stripeInvoiceId)) {
      continue;
    }
    seen.add(row.stripeInvoiceId);
    batch.push(row);
    if (batch.length >= BATCH_SIZE) {
      await flush();
    }
  }
  await flush();

  for await (const creditNote of stripe.creditNotes.list({
    created: { gte },
    limit: 100,
  })) {
    const invoiceId =
      typeof creditNote.invoice === "string"
        ? creditNote.invoice
        : creditNote.invoice?.id;
    if (!invoiceId || seen.has(invoiceId)) {
      continue;
    }
    seen.add(invoiceId);
    await refreshStripeInvoice(invoiceId);
    count += 1;
  }

  // Bounded below as well as above: an invoice written off in practice but
  // never voided in Stripe stays non-terminal for ever, and re-reading every
  // one of them would add a round trip a night forever, none of which can
  // change anything.
  const unsettledFrom = new Date(
    options.since.getTime() - UNSETTLED_LOOKBACK_MS,
  );
  const unsettled = await StripeInvoice.query()
    .select("stripeInvoiceId")
    .whereIn("status", ["open", "uncollectible"])
    .where("stripeCreatedAt", ">=", unsettledFrom.toISOString())
    .where("stripeCreatedAt", "<", options.since.toISOString());
  for (const row of unsettled) {
    if (seen.has(row.stripeInvoiceId)) {
      continue;
    }
    await refreshStripeInvoice(row.stripeInvoiceId);
    count += 1;
  }

  await StripeInvoiceSync.query().insert({
    sinceDate: options.since.toISOString(),
    completedAt: new Date().toISOString(),
  });

  return count;
}
