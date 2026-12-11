import { invariant } from "@argos/util/invariant";
import type { EmitterWebhookEvent } from "@octokit/webhooks";
import { captureException } from "@sentry/node";

import {
  Account,
  GithubAccount,
  GithubInstallation,
  Plan,
  Subscription,
} from "@/database/models";
import { RUNNING_SUBSCRIPTION_STATUSES } from "@/database/models/Subscription";
import { getOrCreateUserAccountFromGhAccount } from "@/database/services/account";
import {
  getGhAccountType,
  getOrCreateGhAccount,
} from "@/database/services/github";
import {
  notifyMarketplacePurchaseIgnored,
  notifySubscriptionStatusUpdate,
} from "@/database/services/subscription";
import { createTeamAccount } from "@/database/services/team";
import { sendNotification } from "@/notification";
import { formatInvoiceTotal, getUnpaidInvoice } from "@/stripe/unpaid-invoice";

export type MarketplacePurchasePurchasedEvent =
  EmitterWebhookEvent<"marketplace_purchase.purchased">["payload"];

type PartialMarketplacePurchasePurchasedEventPayload = {
  marketplace_purchase: {
    account: {
      id: number;
      type: string;
      login: string;
      organization_billing_email: string | null;
    };
  };
};

const getOrCreateGhAccountFromEvent = async (
  payload: MarketplacePurchasePurchasedEvent,
): Promise<GithubAccount> => {
  const accountType = getGhAccountType(
    payload.marketplace_purchase.account.type,
  );
  const ghAccount = await getOrCreateGhAccount({
    githubId: payload.marketplace_purchase.account.id,
    login: payload.marketplace_purchase.account.login,
    type: accountType,
    fallbackEmail:
      payload.marketplace_purchase.account.organization_billing_email,
  });
  return ghAccount;
};

const findRelevantUserTeam = async (
  userAccount: Account,
  payload: MarketplacePurchasePurchasedEvent,
  githubAccountId: null | string,
): Promise<Account> => {
  // Got the user entity linked to this account (to get teams)
  const user = await userAccount.$relatedQuery("user").first();
  invariant(user, "Expected a user account");
  // Got the teams owned by the user
  const ownedTeams = await user
    .$relatedQuery("ownedTeams")
    .withGraphFetched("account.projects.githubRepository.githubAccount");
  // Find the team containing projects linked to the GitHub organization
  const relevantTeams = ownedTeams.filter((team) => {
    // Deleted projects keep their repository link, so one would still make a
    // team count as relevant — and two relevant teams skip the single-match
    // branch below and attach the purchase to a brand-new empty team.
    return team.account.projects.some((project) => {
      if (project.deletedAt) {
        return false;
      }
      if (!project.githubRepository) {
        return false;
      }
      return (
        project.githubRepository.githubAccount.githubId ===
        payload.marketplace_purchase.account.id
      );
    });
  });
  // If there is one relevant team, we use it
  if (relevantTeams.length === 1) {
    const relevantTeam = relevantTeams[0];
    invariant(relevantTeam?.account, "account not fetched");
    // `changed` and `cancelled` events find the team through this link only:
    // without it they are dropped and the team keeps the plan for good.
    if (githubAccountId && !relevantTeam.account.githubAccountId) {
      return relevantTeam.account.$query().patchAndFetch({ githubAccountId });
    }
    return relevantTeam.account;
  }
  // If there is no relevant team, we create a new team
  const team = await createTeamAccount({
    name: payload.marketplace_purchase.account.login,
    ownerId: user.id,
    githubAccountId,
  });
  return team;
};

export const getOrCreateAccountFromEvent = async (
  payload: MarketplacePurchasePurchasedEvent,
): Promise<Account> => {
  const ghAccount = await getOrCreateGhAccountFromEvent(payload);
  const account = await ghAccount.$relatedQuery("account").first();
  // If the account is already linked to a team or a user
  if (account) {
    // If there is a team account found, fine we return it
    if (account.type === "team") {
      return account;
    }

    // If the account is linked to a user, we will try to find a team account
    return findRelevantUserTeam(account, payload, null);
  }

  // If there is no team account found, then we will try several things:
  // -> The buyer has an account on Argos
  //   -> The buyer has a team containing projects linked to the GitHub organization
  //      -> Use this team
  //   -> The buyer has no relevant team
  //      -> Create a new team
  // -> The buyer hasn't an account on Argos
  //   -> Create a new account
  //   -> Create a new team
  // Find or create the GitHub account of the sender (buyer)
  const userGhAccount = await getOrCreateGhAccount({
    githubId: payload.sender.id,
    login: payload.sender.login,
    type: getGhAccountType(payload.sender.type),
    fallbackEmail: payload.sender.email,
  });
  // Find or create the Argos account linked to the GitHub account of the sender (buyer)
  const { account: userAccount } = await getOrCreateUserAccountFromGhAccount({
    ghAccount: userGhAccount,
    attachToAccount: null,
  });
  return findRelevantUserTeam(userAccount, payload, ghAccount.id);
};

export const getAccount = async (
  payload: PartialMarketplacePurchasePurchasedEventPayload,
): Promise<Account | null> => {
  const type = payload.marketplace_purchase.account.type.toLowerCase();
  invariant(
    type === "user" || type === "organization",
    `account of "${type}" is not supported`,
  );
  const githubAccount = await getOrCreateGhAccount({
    githubId: payload.marketplace_purchase.account.id,
    login: payload.marketplace_purchase.account.login,
    type: getGhAccountType(payload.marketplace_purchase.account.type),
    fallbackEmail:
      payload.marketplace_purchase.account.organization_billing_email,
  });
  const account = await githubAccount.$relatedQuery("account").first();
  return account ?? null;
};

export const getGithubPlan = async (payload: {
  marketplace_purchase: { plan?: { id: number } };
}) => {
  const githubId = payload.marketplace_purchase.plan?.id;
  invariant(githubId, "missing githubId");
  const plan = await Plan.query()
    .findOne({ githubPlanId: githubId })
    .throwIfNotFound();
  return plan;
};

/**
 * The GitHub Marketplace subscription a team is on. Marketplace events are
 * applied to it rather than to `getActiveSubscription()`, which may pick a
 * Stripe subscription running next to it.
 */
export async function getRunningGithubSubscription(
  account: Account,
): Promise<Subscription | null> {
  const subscription = await Subscription.query()
    .where({ accountId: account.id, provider: "github" })
    .whereRaw("?? < now()", "startDate")
    .whereIn("status", RUNNING_SUBSCRIPTION_STATUSES)
    .where((query) =>
      query.whereNull("endDate").orWhereRaw("?? >= now()", "endDate"),
    )
    .orderBy("startDate", "desc")
    .first();
  return subscription ?? null;
}

/**
 * The statuses of a Stripe subscription that has charged the team or is about
 * to. A trial is left out: taking the Marketplace plan instead of converting it
 * is a legitimate way to become a customer.
 */
const BILLED_STRIPE_SUBSCRIPTION_STATUSES: Subscription["status"][] = [
  "active",
  "past_due",
  "unpaid",
];

/**
 * The Stripe subscription a team has to end before a GitHub Marketplace plan
 * applies to it.
 */
async function getBilledStripeSubscription(
  account: Account,
): Promise<Subscription | null> {
  const subscription = await Subscription.query()
    .where({ accountId: account.id, provider: "stripe" })
    .whereIn("status", BILLED_STRIPE_SUBSCRIPTION_STATUSES)
    .where((query) =>
      query.whereNull("endDate").orWhereRaw("?? >= now()", "endDate"),
    )
    .orderBy("startDate", "desc")
    .first();
  return subscription ?? null;
}

/**
 * Leave a GitHub Marketplace purchase unapplied for a team that Stripe bills
 * or that owes a Stripe invoice.
 *
 * A Marketplace plan recorded next to a Stripe subscription takes over as soon
 * as it includes more screenshots, which stops the usage from being reported
 * to Stripe: the team would get out of its metered plan without ending it. And
 * a team that let a Stripe invoice go unpaid would get a plan back by buying it
 * elsewhere.
 *
 * GitHub charges the purchase whatever Argos does with it, so the team's
 * billing users are told to cancel it, and staff is notified.
 *
 * Returns `true` when the purchase has been ignored.
 */
export async function ignorePurchaseOverStripe(input: {
  account: Account;
  plan: Plan;
}): Promise<boolean> {
  const { account, plan } = input;
  const [stripeSubscription, unpaidInvoice] = await Promise.all([
    getBilledStripeSubscription(account),
    getUnpaidInvoice(account),
  ]);
  if (!stripeSubscription && !unpaidInvoice) {
    return false;
  }

  // A running subscription is named first: its unpaid invoice, if any, is
  // settled from the same billing page.
  const unpaidInvoiceTotal =
    !stripeSubscription && unpaidInvoice
      ? formatInvoiceTotal(unpaidInvoice)
      : null;

  // The purchase is ignored either way: failing to tell about it must not
  // turn the webhook into an error.
  try {
    const recipients = await account.$getUserIdsWithPermission("billing");
    await Promise.all([
      notifyMarketplacePurchaseIgnored({
        account,
        planName: plan.displayName,
        reason: stripeSubscription
          ? `the team has a Stripe subscription (${stripeSubscription.status})`
          : `the team has an unpaid Stripe invoice (${unpaidInvoiceTotal})`,
      }),
      recipients.length > 0
        ? sendNotification({
            type: "marketplace_purchase_ignored",
            data: {
              accountName: account.name,
              accountSlug: account.slug,
              planName: plan.displayName,
              unpaidInvoiceTotal,
            },
            recipients,
          })
        : null,
    ]);
  } catch (error) {
    captureException(error, { extra: { accountId: account.id } });
  }

  return true;
}

export async function cancelSubscription(
  payload: { effective_date: string },
  account: Account,
) {
  const githubSubscription = await getRunningGithubSubscription(account);
  if (githubSubscription) {
    const subscriptionData = {
      endDate: payload.effective_date,
      // GitHub states no date of its own: the event is the request.
      canceledAt: new Date().toISOString(),
      status: "canceled" as const,
    };
    await Promise.all([
      Subscription.query()
        .findById(githubSubscription.id)
        .patch(subscriptionData),
      notifySubscriptionStatusUpdate({
        provider: "github",
        status: subscriptionData.status,
        account,
      }),
    ]);
  }
}

export async function getOrCreateInstallation({
  githubId,
  deleted = false,
  app,
}: {
  githubId: number;
  deleted?: boolean;
  app: GithubInstallation["app"];
}) {
  const data = deleted
    ? {
        app,
        githubId,
        deleted: true,
        githubToken: null,
        githubTokenExpiresAt: null,
        proxy: false,
      }
    : { app, githubId, deleted: false, proxy: false };
  const installation = await GithubInstallation.query().findOne({ githubId });
  if (installation) {
    if (installation.deleted !== deleted) {
      return GithubInstallation.query().patchAndFetchById(installation.id, {
        ...data,
        proxy: installation.proxy,
      });
    }
    return installation;
  }
  return GithubInstallation.query().insertAndFetch(data);
}
