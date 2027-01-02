import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";

/** The statuses an invoice counts under: raised, and not written off. */
export const COUNTED_INVOICE_STATUSES = ["paid", "open"];

/**
 * The invoices that state what a subscription costs per cycle.
 *
 * A proration from a plan change or a threshold bill is a fraction of a cycle,
 * and reading the last one of those would understate what the team paid.
 */
export const CYCLE_BILLING_REASONS = [
  "subscription_create",
  "subscription_cycle",
];

/**
 * Finalized and still owed. "open" is also where a bill sits during Stripe's
 * payment retries; "uncollectible" is where Stripe leaves it once they are
 * exhausted.
 */
export const UNPAID_INVOICE_STATUSES = ["open", "uncollectible"];

/**
 * One line of a mirrored invoice, as the revenue page reads it.
 *
 * Amounts are in the currency's minor unit, excluding tax and net of the
 * discounts Stripe allocated to the line, before any credit note.
 */
export type StripeInvoiceLine = {
  amount: number;
  /** The stretch the line covers, as Stripe states it. */
  periodStart: string;
  periodEnd: string;
  /**
   * How often its price bills (`month`, `year`…), or null for a one-off.
   */
  interval: string | null;
  /** Whether a recurring price bills a set quantity (`licensed`) or what was used (`metered`). */
  usageType: string | null;
  /**
   * True on the line of a tier's flat amount: a fixed fee for the period,
   * whatever was used, even on a `metered` price.
   */
  flatFee: boolean;
  /** True on a line that prorates a subscription change. */
  proration: boolean;
};

const stripeInvoiceLineSchema = {
  type: "object",
  required: [
    "amount",
    "periodStart",
    "periodEnd",
    "interval",
    "usageType",
    "flatFee",
    "proration",
  ],
  properties: {
    amount: { type: "number" },
    periodStart: { type: "string" },
    periodEnd: { type: "string" },
    interval: { type: ["string", "null"] },
    usageType: { type: ["string", "null"] },
    flatFee: { type: "boolean" },
    proration: { type: "boolean" },
  },
};

/**
 * Mirror of a Stripe invoice — the fields the revenue page reads.
 *
 * Kept in sync by the Stripe webhooks plus a reconciliation sweep
 * (`stripe/bin/sync-stripe-invoices.ts`); the invoice itself stays in Stripe.
 * Amounts are in the currency's minor unit, as Stripe states them.
 */
export class StripeInvoice extends Model {
  static override tableName = "stripe_invoices";

  // Listed because the schema's `allOf` hides it from Objection, which would
  // otherwise hand Postgres an array where it expects JSON.
  static override get jsonAttributes() {
    return ["lines"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object",
        required: [
          "stripeInvoiceId",
          "stripeCustomerId",
          "stripeCreatedAt",
          "status",
          "currency",
          "total",
          "creditedAmountExcludingTax",
        ],
        properties: {
          stripeInvoiceId: { type: "string" },
          stripeCustomerId: { type: "string" },
          stripeSubscriptionId: { type: ["string", "null"] },
          stripeCreatedAt: { type: "string" },
          status: { type: "string" },
          billingReason: { type: ["string", "null"] },
          currency: { type: "string" },
          total: { type: "number" },
          totalExcludingTax: { type: ["number", "null"] },
          totalTaxesAmount: { type: ["number", "null"] },
          creditedAmountExcludingTax: { type: "number" },
          refundedAmount: { type: "number" },
          periodStart: { type: ["string", "null"] },
          periodEnd: { type: ["string", "null"] },
          number: { type: ["string", "null"] },
          hostedInvoiceUrl: { type: ["string", "null"] },
          invoicePdfUrl: { type: ["string", "null"] },
          lines: {
            anyOf: [
              { type: "array", items: stripeInvoiceLineSchema },
              { type: "null" },
            ],
          },
          finalizedAt: { type: ["string", "null"] },
          eurRate: { type: ["number", "null"] },
        },
      },
    ],
  };

  stripeInvoiceId!: string;
  stripeCustomerId!: string;
  stripeSubscriptionId!: string | null;
  /** Stripe's own `created`, which is what files an invoice into a month. */
  stripeCreatedAt!: string;
  status!: string;
  billingReason!: string | null;
  currency!: string;
  total!: number;
  totalExcludingTax!: number | null;
  /** The listed taxes added up — the fallback when no pre-tax total is stated. */
  totalTaxesAmount!: number | null;
  /**
   * The credit notes' ex-tax totals added up — ex-tax like the base they are
   * taken off, where the invoice's own rollup fields are tax-inclusive.
   */
  creditedAmountExcludingTax!: number;
  /**
   * What the payments gave back, tax included: Stripe keeps a refunded
   * invoice `paid`, so this is the only place a refund shows.
   */
  refundedAmount!: number;
  /**
   * The longest stretch one of the invoice's lines covers, resolved at
   * ingest — what tells an annual bill from a true-up.
   */
  periodStart!: string | null;
  periodEnd!: string | null;
  /**
   * The number that reads on the document, which is how a customer refers to
   * an invoice. Null on the rare invoice Stripe never numbered — a draft
   * voided before finalization.
   */
  number!: string | null;
  /** Stripe's hosted copy, where the invoice can be read and paid. */
  hostedInvoiceUrl!: string | null;
  invoicePdfUrl!: string | null;
  /**
   * Every line of the invoice. Null on a row mirrored before lines were, until
   * a deep sweep re-reads it.
   */
  lines!: StripeInvoiceLine[] | null;
  /**
   * When the invoice took effect: Stripe's `effective_at`, else when it was
   * finalized. What files a bill into a month. Null like `lines`.
   */
  finalizedAt!: string | null;
  /**
   * Euros per unit of `currency`, as Stripe settled the invoice's payments.
   * Null on a euro invoice, and on one not paid through Stripe (out of band,
   * or not paid yet).
   */
  eurRate!: number | null;
}
