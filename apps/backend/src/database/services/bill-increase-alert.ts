import { invariant } from "@argos/util/invariant";
import { mean } from "lodash-es";

import { transaction } from "@/database";
import { createJob } from "@/job-core";
import {
  createNotificationWorkflow,
  type NotificationInput,
} from "@/notification";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { getInvoiceRevenue } from "@/stripe/revenue";

import {
  Account,
  COUNTED_INVOICE_STATUSES,
  CYCLE_BILLING_REASONS,
  StripeInvoice,
} from "../models";
import {
  getAccountBillings,
  getEstimatedPeriodAmount,
  getProjectScreenshotCounts,
  getRunningPeriod,
} from "./period-usage";
import { pushForUsageBasedTeams } from "./usage-based-teams";

/** How many of the last cycle invoices the next one is compared with. */
const COMPARED_INVOICES_COUNT = 3;

/** How many times their average the next invoice has to head for. */
const PROJECTED_RATIO = 2;

/**
 * How many times their average the running period has to cost already. The
 * projection alone takes a busy first week for a busy month.
 */
const CURRENT_RATIO = 1.5;

/**
 * What the next invoice has to head for, in the subscription's currency: under
 * it, a bill that doubled is still a small one.
 */
const MIN_PROJECTED_AMOUNT = 250;

const LISTED_PROJECTS_COUNT = 3;

type BillIncreaseData = NotificationInput<"bill_increase">["data"];

/** What the last cycle invoices of a subscription came to, before tax. */
async function getPastInvoiceAmounts(input: {
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  currency: string;
}): Promise<number[]> {
  const invoices = await StripeInvoice.query()
    .where(input)
    .whereIn("billingReason", CYCLE_BILLING_REASONS)
    .whereIn("status", COUNTED_INVOICE_STATUSES)
    .orderBy("stripeCreatedAt", "desc");
  return invoices
    .map((invoice) => getInvoiceRevenue(invoice).amount)
    // A trial opens on an invoice of zero, which is not what the team pays.
    .filter((amount) => amount > 0)
    .slice(0, COMPARED_INVOICES_COUNT);
}

/**
 * The projects whose usage grew the most since the previous period, both read
 * over the time the running one has been open for.
 */
async function getGrowingProjects(input: {
  accountId: string;
  period: { from: Date; to: Date };
  previousFrom: Date;
}): Promise<BillIncreaseData["projects"]> {
  const { accountId, period, previousFrom } = input;
  const elapsed = period.to.getTime() - period.from.getTime();
  // The previous period can be shorter than the time elapsed in this one.
  const previousTo = new Date(
    Math.min(previousFrom.getTime() + elapsed, period.from.getTime()),
  );
  const [current, previous] = await Promise.all([
    getProjectScreenshotCounts({
      accountId,
      from: period.from,
      to: period.to,
    }),
    getProjectScreenshotCounts({
      accountId,
      from: previousFrom,
      to: previousTo,
    }),
  ]);
  const previousCountById = new Map(
    previous.map((project) => [project.projectId, project.count]),
  );
  return current
    .map((project) => ({
      name: project.name,
      current: project.count,
      previous: previousCountById.get(project.projectId) ?? 0,
    }))
    .filter((project) => project.current > project.previous)
    .sort((a, b) => b.current - b.previous - (a.current - a.previous))
    .slice(0, LISTED_PROJECTS_COUNT);
}

/**
 * The bill increase a team is heading for, with the start of the billing
 * period it belongs to. Null when its next invoice looks like the past ones,
 * or when there is nothing to tell it from.
 */
async function getBillIncrease(
  account: Account,
): Promise<{ periodStart: Date; data: BillIncreaseData } | null> {
  const subscription = await account
    .$getSubscriptionManager()
    .getActiveSubscription();
  if (
    !subscription?.plan?.usageBased ||
    // A yearly plan is invoiced once a year, and its monthly report already
    // projects the overage of the term.
    subscription.plan.interval !== "month" ||
    !subscription.stripeSubscriptionId ||
    !account.stripeCustomerId ||
    checkIsAlerted(account, subscription.getPeriodStart(new Date(), "month", 0))
  ) {
    return null;
  }

  const billings = await getAccountBillings([account]);
  const billing = billings.get(account.id);
  invariant(billing, "every requested account comes back with its billing");
  const { flatPrice, addOns } = billing;
  const period = getRunningPeriod(billing);
  if (
    flatPrice === null ||
    // On a trial.
    !period ||
    // Too young to read a pace off.
    period.projectedAdditionalScreenshotCost === null
  ) {
    return null;
  }

  const { currency } = subscription;
  invariant(currency, "a usage-based Stripe subscription has a currency");
  const pastAmounts = await getPastInvoiceAmounts({
    stripeCustomerId: account.stripeCustomerId,
    stripeSubscriptionId: subscription.stripeSubscriptionId,
    currency,
  });
  if (pastAmounts.length === 0) {
    return null;
  }

  const averageAmount = mean(pastAmounts);
  const projectedOverage = period.projectedAdditionalScreenshotCost;
  const currentAmount = getEstimatedPeriodAmount({ flatPrice, addOns, period });
  const projectedAmount = getEstimatedPeriodAmount({
    flatPrice,
    addOns,
    period: { additionalScreenshotCost: projectedOverage },
  });
  if (
    projectedAmount < MIN_PROJECTED_AMOUNT ||
    projectedAmount < averageAmount * PROJECTED_RATIO ||
    currentAmount < averageAmount * CURRENT_RATIO ||
    // On an unchanged plan, this follows from the projected ratio. It leaves
    // out a bill that grew from an upgrade or an add-on, which the team chose.
    projectedOverage < averageAmount * (PROJECTED_RATIO - 1)
  ) {
    return null;
  }

  return {
    periodStart: period.from,
    data: {
      accountName: account.name,
      accountSlug: account.slug,
      currency,
      currentAmount,
      projectedAmount,
      averageAmount,
      invoicesCount: pastAmounts.length,
      periodEndDate: period.endsAt.toISOString(),
      projects: await getGrowingProjects({
        accountId: account.id,
        period,
        previousFrom: subscription.getPeriodStart(period.to, "month", -1),
      }),
      spendLimit: account.meteredSpendLimitByPeriod,
      pausesBuilds: account.blockWhenSpendLimitIsReached,
    },
  };
}

/** Whether the team was already alerted in the period opened at `from`. */
function checkIsAlerted(account: Account, from: Date): boolean {
  return (
    account.lastBillIncreaseAlertAt !== null &&
    new Date(account.lastBillIncreaseAlertAt) >= from
  );
}

/**
 * Tell the members managing the billing of a team that its next invoice is
 * heading well above the past ones, while the period still runs and they can
 * act on it. Sent once per billing period at most.
 */
export async function sendBillIncreaseAlert(accountId: string): Promise<void> {
  const account = await Account.query().findById(accountId);
  // Deleted between the enqueueing and this run.
  if (!account) {
    return;
  }

  const increase = await getBillIncrease(account);
  if (!increase) {
    return;
  }

  const recipients = await account.$getUserIdsWithPermission("billing");
  if (recipients.length === 0) {
    return;
  }

  const workflow = await transaction(async (trx) => {
    // The update makes the check itself: no row updated means a concurrent run
    // already alerted the team in this period.
    const claimed = await Account.query(trx)
      .patch({ lastBillIncreaseAlertAt: new Date().toISOString() })
      .where("id", account.id)
      .where((query) =>
        query
          .whereNull("lastBillIncreaseAlertAt")
          .orWhere(
            "lastBillIncreaseAlertAt",
            "<",
            increase.periodStart.toISOString(),
          ),
      )
      .returning("id");
    if (claimed.length === 0) {
      return null;
    }
    return createNotificationWorkflow(
      { type: "bill_increase", data: increase.data, recipients },
      trx,
    );
  });
  if (workflow) {
    await notificationWorkflowJob.push(workflow.id);
  }
}

export const billIncreaseAlertJob = createJob<string>(
  "billIncreaseAlert",
  { perform: sendBillIncreaseAlert },
  // Two months of builds, on a large team.
  { timeout: 60_000 },
);

export async function enqueueBillIncreaseAlerts(): Promise<void> {
  await pushForUsageBasedTeams(billIncreaseAlertJob);
}
