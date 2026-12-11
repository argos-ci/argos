import {
  StripeInvoice,
  Subscription,
  UNPAID_INVOICE_STATUSES,
} from "@/database/models";
import type { Account } from "@/database/models";
import { boom } from "@/util/error";

/**
 * Whether an invoice charges screenshots taken beyond the plan, rather than
 * only the plan and its add-ons.
 */
function checkBillsUsage(invoice: StripeInvoice): boolean {
  // Lines the mirror has not read yet: nothing says the invoice is only the
  // plan's fee, so it is taken for a debt.
  if (!invoice.lines) {
    return true;
  }
  return invoice.lines.some(
    (line) => line.usageType === "metered" && !line.flatFee && line.amount > 0,
  );
}

/**
 * The latest invoice a team still owes on one of its Stripe subscriptions,
 * ended ones included. A team that owes one gets no new subscription until it
 * is paid, or until staff voids it in Stripe.
 *
 * The first charge of a trial that converted and never paid is not a debt: the
 * team may never have meant to become a customer, and it used nothing beyond
 * the plan. It counts once the subscription has paid an invoice, or when the
 * invoice bills usage.
 *
 * Narrowed to the team's own subscriptions: a Stripe customer can bill several
 * teams, and one of them must not answer for the debt of another.
 */
export async function getUnpaidInvoice(
  account: Pick<Account, "id" | "stripeCustomerId">,
): Promise<StripeInvoice | null> {
  const { stripeCustomerId } = account;
  if (!stripeCustomerId) {
    return null;
  }
  const billed = () =>
    StripeInvoice.query()
      .where("stripeCustomerId", stripeCustomerId)
      .whereIn(
        "stripeSubscriptionId",
        Subscription.query()
          .select("stripeSubscriptionId")
          .where({ accountId: account.id, provider: "stripe" })
          .whereNotNull("stripeSubscriptionId"),
      )
      .where("total", ">", 0);

  const unpaidInvoices = await billed()
    .whereIn("status", UNPAID_INVOICE_STATUSES)
    .orderBy("stripeCreatedAt", "desc");
  if (unpaidInvoices.length === 0) {
    return null;
  }

  const paidInvoices = await billed()
    .distinct("stripeSubscriptionId")
    .where("status", "paid");
  const payingSubscriptionIds = new Set(
    paidInvoices.map((invoice) => invoice.stripeSubscriptionId),
  );

  return (
    unpaidInvoices.find(
      (invoice) =>
        checkBillsUsage(invoice) ||
        payingSubscriptionIds.has(invoice.stripeSubscriptionId),
    ) ?? null
  );
}

/**
 * How an unpaid invoice reads in a sentence: "$609.11".
 */
export function formatInvoiceTotal(
  invoice: Pick<StripeInvoice, "total" | "currency">,
): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: invoice.currency,
  }).format(invoice.total / 100);
}

/**
 * Refuse a new subscription to a team that owes an invoice.
 */
export async function assertNoUnpaidInvoice(
  account: Pick<Account, "id" | "stripeCustomerId">,
): Promise<void> {
  const invoice = await getUnpaidInvoice(account);
  if (invoice) {
    throw boom(
      409,
      `This team has an unpaid invoice of ${formatInvoiceTotal(invoice)}. Pay it from the team billing settings to subscribe again.`,
    );
  }
}
