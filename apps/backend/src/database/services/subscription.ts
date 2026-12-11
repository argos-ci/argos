import { assertNever } from "@argos/util/assertNever";
import { captureException } from "@sentry/node";

import { formatDiscordLink, getAccountUrl, notifyDiscord } from "@/discord";

import { Account, type Plan, type Subscription } from "../models";

/**
 * Statuses only used in notifications:
 * - `cancel_scheduled`: the team asked to cancel at the end of the period.
 * - `trial_expired`: the trial reached its scheduled end without a payment
 *   method, so the subscription was closed without anyone canceling it.
 */
type SubscriptionStatus =
  | Subscription["status"]
  | "cancel_scheduled"
  | "trial_expired";

/**
 * What a team behind on payment owes, in the currency's major unit.
 */
export type AmountDue = {
  amount: number;
  currency: string;
};

function formatAmount({ amount, currency }: AmountDue): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    amount,
  );
}

function getProviderName(provider: Subscription["provider"]) {
  switch (provider) {
    case "stripe":
      return "Stripe";

    case "github":
      return "GitHub";

    default:
      assertNever(provider);
  }
}

function getStatusMessage(args: {
  status: SubscriptionStatus;
  previousStatus: SubscriptionStatus | undefined;
}) {
  const { status, previousStatus } = args;

  switch (status) {
    case "active":
      if (previousStatus === "trialing") {
        return `🎉 Subscription activated from trial`;
      }

      return `🎉 Subscription activated`;

    case "trialing":
      return `🚀 Trial started`;

    case "canceled":
      if (previousStatus === "trialing") {
        return `❌ Trial canceled by the team`;
      }

      return `❌ Subscription canceled`;

    case "trial_expired":
      return `⌛ Trial expired`;

    case "cancel_scheduled":
      return `⏳ Subscription has been marked to cancel`;

    default:
      return `⚠️ Subscription status changed to *${status}*`;
  }
}

/**
 * Notify a subscription status update.
 */
export async function notifySubscriptionStatusUpdate(args: {
  provider: Subscription["provider"];
  status: SubscriptionStatus;
  account: Account;
  previousStatus?: SubscriptionStatus;
  cancelReason?: string | undefined | null;
  amountDue?: AmountDue | null;
}) {
  const {
    provider,
    status,
    account,
    previousStatus,
    cancelReason: reason,
    amountDue,
  } = args;

  const providerName = getProviderName(provider);
  const statusMessage = getStatusMessage({ status, previousStatus });

  try {
    await notifyDiscord({
      content: [
        `${providerName} • ${statusMessage}`,
        reason ? `📝 Reason: ${reason}` : "",
        ...formatAccountLines(account, provider),
        amountDue ? `💸 Amount due: ${formatAmount(amountDue)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    });
  } catch (error) {
    captureException(error);
  }
}

/**
 * Notify that a trialing team has added its payment method, so it will convert
 * to a paid subscription instead of being canceled when the trial ends.
 */
export async function notifyPaymentMethodAdded(args: {
  provider: Subscription["provider"];
  account: Account;
}) {
  const { provider, account } = args;
  const providerName = getProviderName(provider);

  try {
    await notifyDiscord({
      content: [
        `${providerName} • 💳 Payment method added during trial`,
        ...formatAccountLines(account, provider),
      ].join("\n"),
    });
  } catch (error) {
    captureException(error);
  }
}

/**
 * A Marketplace plan with its monthly list price: "Pro L ($500/month)". GitHub
 * shares no invoices, so the list price is the closest Argos knows to what the
 * team pays; a yearly purchase is billed ten times that.
 */
function formatGithubPlan(
  plan: Pick<Plan, "displayName" | "githubMonthlyPriceCents">,
): string {
  if (plan.githubMonthlyPriceCents === null) {
    return plan.displayName;
  }
  const price = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "usd",
    maximumFractionDigits: 0,
  }).format(plan.githubMonthlyPriceCents / 100);
  return `${plan.displayName} (${price}/month)`;
}

/**
 * Notify that a team moved from one GitHub Marketplace plan to another.
 */
export async function notifyGithubPlanChange(args: {
  account: Account;
  previousPlan: Plan;
  plan: Plan;
}) {
  const { account, previousPlan, plan } = args;

  try {
    await notifyDiscord({
      content: [
        `GitHub • 🔀 Plan changed: ${formatGithubPlan(previousPlan)} → ${formatGithubPlan(plan)}`,
        ...formatAccountLines(account, "github"),
      ].join("\n"),
    });
  } catch (error) {
    captureException(error);
  }
}

/**
 * Notify that a GitHub Marketplace purchase was left unapplied, and why.
 */
export async function notifyMarketplacePurchaseIgnored(args: {
  account: Account;
  planName: string;
  reason: string;
}) {
  const { account, planName, reason } = args;

  try {
    await notifyDiscord({
      content: [
        `GitHub • 🚫 Marketplace purchase ignored (${planName})`,
        `📝 Reason: ${reason}`,
        ...formatAccountLines(account, "stripe"),
      ].join("\n"),
    });
  } catch (error) {
    captureException(error);
  }
}

/**
 * Build the shared account identity used by every subscription notification:
 * the team name linked to the team in the app (the name falls back to the slug
 * so it is never "null"), and, for Stripe, a link to the customer in the Stripe
 * dashboard.
 */
function formatAccountLines(
  account: Account,
  provider: Subscription["provider"],
): string[] {
  const lines = [
    `👤 ${formatDiscordLink(account.displayName, getAccountUrl(account.slug))} (ID: ${account.id})`,
  ];

  if (provider === "stripe" && account.stripeCustomerId) {
    lines.push(
      `🔗 ${formatDiscordLink(
        "View in Stripe",
        `https://dashboard.stripe.com/customers/${account.stripeCustomerId}`,
      )}`,
    );
  }

  return lines;
}
