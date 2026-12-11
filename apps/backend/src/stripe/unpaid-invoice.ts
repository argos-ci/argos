import {
  StripeInvoice,
  Subscription,
  UNPAID_INVOICE_STATUSES,
} from "@/database/models";
import type { Account } from "@/database/models";
import { boom } from "@/util/error";

/**
 * The latest invoice a team still owes on one of its Stripe subscriptions,
 * ended ones included. A team that owes one gets no new subscription until it
 * is paid, or until staff voids it in Stripe.
 *
 * Narrowed to the team's own subscriptions: a Stripe customer can bill several
 * teams, and one of them must not answer for the debt of another.
 */
export async function getUnpaidInvoice(
  account: Pick<Account, "id" | "stripeCustomerId">,
): Promise<StripeInvoice | null> {
  if (!account.stripeCustomerId) {
    return null;
  }
  const invoice = await StripeInvoice.query()
    .where("stripeCustomerId", account.stripeCustomerId)
    .whereIn(
      "stripeSubscriptionId",
      Subscription.query()
        .select("stripeSubscriptionId")
        .where({ accountId: account.id, provider: "stripe" })
        .whereNotNull("stripeSubscriptionId"),
    )
    .whereIn("status", UNPAID_INVOICE_STATUSES)
    .where("total", ">", 0)
    .orderBy("stripeCreatedAt", "desc")
    .first();
  return invoice ?? null;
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
