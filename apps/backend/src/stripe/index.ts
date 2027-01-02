import { invariant } from "@argos/util/invariant";
import { captureException } from "@sentry/node";
import { NotFoundError } from "objection";
import Stripe from "stripe";
import { z } from "zod";

import config from "@/config";
import {
  Account,
  CANCELLATION_FEEDBACKS,
  CANCELLATION_REASONS,
  Plan,
  Subscription,
  TeamOutreach,
} from "@/database/models";
import { computeAdditionalScreenshots } from "@/database/services/additional-screenshots";
import {
  type AmountDue,
  notifyPaymentMethodAdded,
  notifySubscriptionStatusUpdate,
} from "@/database/services/subscription";
import { sendNotification } from "@/notification";
import { redisLock } from "@/util/redis";

import {
  deleteStripeInvoice,
  refreshStripeInvoice,
  refreshStripeInvoicesPaidBy,
} from "./invoice-mirror";

export type { Stripe };

async function getPlanFromStripeProductId(stripeProductId: string) {
  return Plan.query()
    .findOne({ stripeProductId })
    .throwIfNotFound({
      message: `can't find plan with stripeProductId: "${stripeProductId}"`,
    });
}

const StripeClientReferenceIdPayloadSchema = z.object({
  accountId: z.string(),
  subscriberId: z.string(),
});

type StripeClientReferenceIdPayload = z.infer<
  typeof StripeClientReferenceIdPayloadSchema
>;

function getCancelReason(
  stripeSubscription: Stripe.Subscription,
): string | undefined | null {
  const cancellationDetails = stripeSubscription.cancellation_details;
  if (!cancellationDetails) {
    return undefined;
  }

  // The comment is the detail behind the picked reason, not a replacement for
  // it: keep both, so a price churn still reads as one when words came with it.
  const parts = [cancellationDetails.feedback, cancellationDetails.comment]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  if (parts.length === 0) {
    return null;
  }

  return parts.join(": ");
}

/**
 * Tell a trial that reached its scheduled end without a payment method (Stripe
 * closes it through `trial_settings.end_behavior.missing_payment_method`) from
 * a trial the team canceled: Stripe reports both as a `canceled` subscription
 * with a `cancellation_requested` reason. A team that cancels ends the trial
 * before its end date, or schedules it with `cancel_at`; an expiry does neither.
 */
function checkTrialExpired(stripeSubscription: Stripe.Subscription): boolean {
  const { trial_end: trialEnd, ended_at: endedAt } = stripeSubscription;
  return Boolean(
    trialEnd && endedAt && endedAt >= trialEnd && !stripeSubscription.cancel_at,
  );
}

/**
 * Status to announce for a Stripe status change, so a trial that simply ran out
 * is not reported as a team canceling.
 */
function getNotifiedStatus(args: {
  status: Subscription["status"];
  previousStatus: Subscription["status"];
  stripeSubscription: Stripe.Subscription;
}): Subscription["status"] | "trial_expired" {
  const { status, previousStatus, stripeSubscription } = args;
  if (
    status === "canceled" &&
    previousStatus === "trialing" &&
    checkTrialExpired(stripeSubscription)
  ) {
    return "trial_expired";
  }
  return status;
}

function hasCancellationFeedbackUpdate(
  previousAttributes: Stripe.Event.Data.PreviousAttributes | undefined,
): boolean {
  if (!previousAttributes || !("cancellation_details" in previousAttributes)) {
    return false;
  }

  const cancellationDetails = previousAttributes.cancellation_details;
  return (
    typeof cancellationDetails === "object" &&
    cancellationDetails !== null &&
    "feedback" in cancellationDetails
  );
}

export function encodeStripeClientReferenceId(
  payload: StripeClientReferenceIdPayload,
): string {
  return Buffer.from(JSON.stringify(payload), "utf8")
    .toString("base64")
    .replaceAll(/=/g, "_");
}

function decodeStripeClientReferenceId(
  clientReferenceId: string,
): StripeClientReferenceIdPayload {
  const json = Buffer.from(
    clientReferenceId.replaceAll(/_/g, "="),
    "base64",
  ).toString("utf-8");
  return StripeClientReferenceIdPayloadSchema.parse(JSON.parse(json));
}

function getClientReferenceIdFromSession(
  session: Stripe.Checkout.Session,
): StripeClientReferenceIdPayload {
  const clientReferenceId = session.client_reference_id;
  invariant(
    clientReferenceId,
    `empty clientReferenceId in Stripe session "${session.id}"`,
  );
  return decodeStripeClientReferenceId(clientReferenceId);
}

function getCustomerIdFromSession(session: Stripe.Checkout.Session): string {
  invariant(
    session.customer,
    `empty customer in Stripe session "${session.id}"`,
  );

  if (typeof session.customer === "string") {
    return session.customer;
  }

  return session.customer.id;
}

async function getStripeSubscriptionFromSession(
  session: Stripe.Checkout.Session,
  stripe: Stripe,
): Promise<Stripe.Subscription> {
  invariant(
    session.subscription,
    `empty subscription in Stripe session "${session.id}"`,
  );

  if (typeof session.subscription === "string") {
    return stripe.subscriptions.retrieve(session.subscription);
  }

  return session.subscription;
}

/** The `type` metadata of the prices that bill usage past the included one. */
const USAGE_PRICE_TYPES = [
  "screenshot",
  "storybook_screenshot",
  "test_minute",
] as const;

export type UsagePriceType = (typeof USAGE_PRICE_TYPES)[number];

export function getSingleItemFromStripeSubscription(
  subscription: Stripe.Subscription,
  type: UsagePriceType,
): Stripe.SubscriptionItem | null {
  const items = subscription.items.data.filter(
    (item) => item.price.metadata["type"] === type,
  );
  if (items.length === 0) {
    return null;
  }
  const item = items[0];
  if (!item) {
    return null;
  }
  invariant(items.length === 1, "multiple items found");
  return item;
}

export function getPlanItemFromStripeSubscription(
  subscription: Stripe.Subscription,
): Stripe.SubscriptionItem {
  // All addons prices have a metadata (type: "addon")
  // all others are considered as plan prices.
  const planItems = subscription.items.data.filter((item) => {
    const type = item.price.metadata["type"];
    return (
      type !== "addon" &&
      !USAGE_PRICE_TYPES.some((usagePriceType) => usagePriceType === type)
    );
  });
  const item = planItems[0];
  invariant(item, "no plan items found");
  invariant(planItems.length === 1, "multiple plan items found");
  return item;
}

function getPlanProductIdFromStripeSubscription(
  subscription: Stripe.Subscription,
): string {
  const item = getPlanItemFromStripeSubscription(subscription);
  const { product } = item.price;
  if (typeof product === "string") {
    return product;
  }
  return product.id;
}

/** Stripe timestamps in whole seconds. */
export function timestampToISOString(date: number): string {
  return new Date(date * 1000).toISOString();
}

export const stripe = new Stripe(config.get("stripe.apiKey"), {
  apiVersion: "2026-12-16.endive",
  typescript: true,
});

/**
 * Whether a real Stripe key is configured, next to the client it guards.
 *
 * Compared against the schema's own default rather than a re-spelled literal,
 * so renaming the placeholder cannot silently turn the check off.
 */
export function checkIsStripeConfigured(): boolean {
  return config.get("stripe.apiKey") !== config.default("stripe.apiKey");
}

async function createArgosSubscriptionFromCheckoutSession({
  account,
  subscriberId,
  session,
  stripe,
}: {
  account: Account;
  subscriberId: string;
  session: Stripe.Checkout.Session;
  stripe: Stripe;
}): Promise<Subscription> {
  const stripeSubscription = await getStripeSubscriptionFromSession(
    session,
    stripe,
  );
  return createArgosSubscriptionFromStripe({
    account,
    subscriberId,
    stripeSubscription,
  });
}

async function getCustomerFromSubscription(
  subscription: Stripe.Subscription,
): Promise<Stripe.Customer | Stripe.DeletedCustomer> {
  if (typeof subscription.customer === "string") {
    return stripe.customers.retrieve(subscription.customer);
  }
  return subscription.customer;
}

async function checkSubscriptionPaymentMethodFilled(
  subscription: Stripe.Subscription,
): Promise<boolean> {
  if (subscription.default_payment_method !== null) {
    return true;
  }
  const customer = await getCustomerFromSubscription(subscription);
  if (customer.deleted) {
    return false;
  }
  return customer.invoice_settings.default_payment_method !== null;
}

const CurrencySchema = z.enum(["usd", "eur"]);

/**
 * Read what a plan price includes from its metadata, set by hand in the Stripe
 * dashboard. A value that is not an integer (such as "1 000 000") leaves the
 * subscription on the default quota of its plan, which then meters overage past
 * the wrong limit: report it so the price gets fixed.
 */
function getIncludedUsageFromPrice(
  price: Stripe.Price,
  key: "includedScreenshots" | "includedTestMinutes",
  stripeSubscriptionId: string,
): number | null {
  const value = price.metadata[key];
  if (!value) {
    return null;
  }
  const included = Number(value);
  if (!Number.isInteger(included)) {
    captureException(new Error(`Invalid ${key} metadata on a Stripe price`), {
      fingerprint: ["stripe-invalid-included-usage", key, price.id],
      extra: { priceId: price.id, stripeSubscriptionId, value },
    });
    return null;
  }
  return included;
}

/** What a unit of usage costs past the included one. Null when never billed. */
function getUsagePrice(
  stripeSubscription: Stripe.Subscription,
  type: UsagePriceType,
): number | null {
  const item = getSingleItemFromStripeSubscription(stripeSubscription, type);
  return item ? getUnitAmountFromPrice(item.price) : null;
}

/**
 * Retried the price informations collected from a Stripe subscription
 * and stored in Argos database.
 */
async function getPriceInfosFromStripeSubscription(
  stripeSubscription: Stripe.Subscription,
): Promise<
  Pick<
    Subscription,
    | "includedScreenshots"
    | "currency"
    | "flatPrice"
    | "additionalScreenshotPrice"
    | "additionalStorybookScreenshotPrice"
    | "includedTestMinutes"
    | "additionalTestMinutePrice"
    | "startDate"
    | "currentPeriodEndDate"
  >
> {
  const planItem = getPlanItemFromStripeSubscription(stripeSubscription);
  const { price } = planItem;

  switch (price.billing_scheme) {
    case "tiered": {
      throw new Error("Tiered mode is not supported");
    }
    case "per_unit": {
      const includedScreenshots = price.tiers_mode
        ? null
        : getIncludedUsageFromPrice(
            price,
            "includedScreenshots",
            stripeSubscription.id,
          );
      // Metered past the included screenshots, so stated along with them only.
      // The rest stands on its own: a plan whose metadata we cannot interpret
      // still has a price, and test minutes to charge.
      const getScreenshotPrice = (type: UsagePriceType) =>
        includedScreenshots === null
          ? null
          : getUsagePrice(stripeSubscription, type);
      return {
        startDate: timestampToISOString(planItem.current_period_start),
        currentPeriodEndDate: timestampToISOString(planItem.current_period_end),
        currency: CurrencySchema.parse(price.currency),
        flatPrice: getFlatPriceFromPlanItem(planItem),
        includedScreenshots,
        additionalScreenshotPrice: getScreenshotPrice("screenshot"),
        additionalStorybookScreenshotPrice: getScreenshotPrice(
          "storybook_screenshot",
        ),
        includedTestMinutes: getIncludedUsageFromPrice(
          price,
          "includedTestMinutes",
          stripeSubscription.id,
        ),
        additionalTestMinutePrice: getUsagePrice(
          stripeSubscription,
          "test_minute",
        ),
      };
    }
    // Stripe types every enum as open (`... | OtherString`) so that a value
    // added server-side does not break the build, which rules out an
    // `assertNever` exhaustiveness check here.
    default:
      throw new Error(`Unsupported billing scheme: ${price.billing_scheme}`);
  }
}

/**
 * What the plan itself costs on this subscription, per billing period.
 *
 * Unlike the included screenshots, this needs no metadata of ours: the
 * recurring amount is a first-class Stripe field, so it cannot be left out when
 * a contract is set up the way a metadata key can. Stored as Stripe states it —
 * in the subscription's currency, for its own interval — which is the same
 * convention `includedScreenshots` follows.
 *
 * Null when the plan is priced by tiers rather than by a unit amount: there is
 * no single figure to store, and failing the whole sync over it would take a
 * subscription offline for the sake of a display detail.
 */
function getFlatPriceFromPlanItem(
  planItem: Stripe.SubscriptionItem,
): number | null {
  const { price } = planItem;

  // A metered price states what one unit costs, not what the plan costs, and
  // Stripe carries no quantity on it. Reading it here would record a fraction
  // of a cent as the price of the plan.
  if (price.recurring?.usage_type === "metered") {
    return null;
  }

  const unitAmount = price.unit_amount_decimal;
  // Absent as well as null: a price by tiers carries no unit amount, and Stripe
  // leaves the field out entirely on some price shapes rather than nulling it.
  if (!unitAmount) {
    return null;
  }

  // Every Argos plan line sits at a quantity of 1, but it is read rather than
  // assumed: a contract billed per seat would otherwise report one seat.
  return (unitAmount.toNumber() / 100) * (planItem.quantity ?? 1);
}

/**
 * Get the unit amount from a Stripe price.
 */
function getUnitAmountFromPrice(price: Stripe.Price): number | null {
  invariant(price.unit_amount_decimal !== null, "unit_amount_decimal is null");
  return price.unit_amount_decimal.toNumber() / 100;
}

const SubscriptionStatusSchema = z.enum([
  "active",
  "canceled",
  "trialing",
  "past_due",
  "incomplete",
  "unpaid",
  "incomplete_expired",
  "paused",
]);

/**
 * Stripe types the subscription status as an open union, so a status introduced
 * after this SDK release also type-checks. Argos stores a closed enum, so an
 * unknown status is rejected here instead of reaching the database.
 */
function resolveSubscriptionStatus(
  status: Stripe.Subscription.Status,
): Subscription["status"] {
  return SubscriptionStatusSchema.parse(status);
}

/**
 * Narrow a value Stripe types as an open union to the vocabulary Argos stores.
 *
 * A value introduced after this SDK release is dropped rather than rejected:
 * unlike a status, it is a detail of the cancellation, and refusing the whole
 * sync over it would leave the subscription's state stale.
 */
function pickKnown<T extends string>(
  values: readonly T[],
  value: string | null | undefined,
): T | null {
  return values.find((known) => known === value) ?? null;
}

/**
 * When and why a subscription stops, as Stripe states it.
 *
 * Read on every sync rather than only when it ends: a cancellation scheduled
 * for the end of the period is stated well before Stripe deletes the
 * subscription, and calling it off clears it again.
 */
function getCancellationDataFromStripe(
  stripeSubscription: Stripe.Subscription,
) {
  const rawEndDate =
    stripeSubscription.ended_at || stripeSubscription.cancel_at;
  const details = stripeSubscription.cancellation_details;

  return {
    endDate: rawEndDate ? timestampToISOString(rawEndDate) : null,
    canceledAt: stripeSubscription.canceled_at
      ? timestampToISOString(stripeSubscription.canceled_at)
      : null,
    cancellationReason: pickKnown(CANCELLATION_REASONS, details?.reason),
    cancellationFeedback: pickKnown(CANCELLATION_FEEDBACKS, details?.feedback),
    cancellationComment: details?.comment?.trim() || null,
  } satisfies Partial<Subscription>;
}

async function getArgosSubscriptionDataFromStripe(
  stripeSubscription: Stripe.Subscription,
) {
  const stripeProductId =
    getPlanProductIdFromStripeSubscription(stripeSubscription);
  const [plan, paymentMethodFilled, infos] = await Promise.all([
    getPlanFromStripeProductId(stripeProductId),
    checkSubscriptionPaymentMethodFilled(stripeSubscription),
    getPriceInfosFromStripeSubscription(stripeSubscription),
  ]);
  const trialEndDate = stripeSubscription.trial_end
    ? timestampToISOString(stripeSubscription.trial_end)
    : null;

  return {
    planId: plan.id,
    provider: "stripe",
    stripeSubscriptionId: stripeSubscription.id,
    trialEndDate,
    paymentMethodFilled,
    status: resolveSubscriptionStatus(stripeSubscription.status),
    ...getCancellationDataFromStripe(stripeSubscription),
    ...infos,
  } satisfies Partial<Subscription>;
}

async function createArgosSubscriptionFromStripe({
  account,
  subscriberId,
  stripeSubscription,
}: {
  account: Account;
  subscriberId: string;
  stripeSubscription: Stripe.Subscription;
}): Promise<Subscription> {
  const data = await getArgosSubscriptionDataFromStripe(stripeSubscription);
  const [newSubscription] = await Promise.all([
    Subscription.query().insertAndFetch({
      ...data,
      accountId: account.id,
      subscriberId,
    }),
    notifySubscriptionStatusUpdate({
      provider: "stripe",
      status: data.status,
      account,
    }),
  ]);
  return newSubscription;
}

/**
 * Cancel a subscription now; one that is already canceled counts as done.
 *
 * Stripe refuses to cancel a canceled subscription with the same 404
 * `resource_missing` it gives an unknown id, though a retrieve still returns
 * it, so the retrieve tells the two apart. It has to come after the cancel:
 * checked first, a concurrent cancel — the same deletion replayed — lands in
 * between and the 404 escapes.
 */
export async function cancelStripeSubscription(subscriptionId: string) {
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (error) {
    if (
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.code === "resource_missing"
    ) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      if (subscription.status === "canceled") {
        return;
      }
    }
    throw error;
  }
}

export type StripeCancellationFeedback =
  Stripe.SubscriptionUpdateParams.CancellationDetails.Feedback;

/**
 * Write a subscription we just mutated back into our own row instead of waiting
 * for the webhook that will replay the same change: the caller is answering a
 * user action, and the screen it refreshes must not show the state from before.
 */
async function syncArgosSubscriptionFromStripe(
  stripeSubscription: Stripe.Subscription,
): Promise<Subscription> {
  const argosSubscription = await getArgosSubscriptionFromStripeSubscriptionId(
    stripeSubscription.id,
  );
  invariant(
    argosSubscription,
    `no Argos subscription found for Stripe subscription id ${stripeSubscription.id}`,
  );
  return updateArgosSubscriptionFromStripe(
    argosSubscription,
    stripeSubscription,
  );
}

/**
 * Stop a subscription at the end of the period it is already paid for, and
 * record why.
 *
 * The survey answers go into Stripe's own `cancellation_details` rather than a
 * table of ours because everything downstream already reads that field: the
 * webhook that alerts Discord (see `getCancelReason`) and Stripe's own churn
 * reporting.
 */
export async function scheduleStripeSubscriptionCancellation(args: {
  subscriptionId: string;
  feedback: StripeCancellationFeedback;
  comment: string | null;
}): Promise<Subscription> {
  const { subscriptionId, feedback, comment } = args;
  const stripeSubscription = await stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: true,
    cancellation_details: { feedback, comment: comment ?? "" },
  });
  return syncArgosSubscriptionFromStripe(stripeSubscription);
}

/**
 * Undo a scheduled cancellation, leaving the subscription running.
 *
 * `cancellation_details` is left alone: the answers the customer gave on their
 * way out are why we asked, and a team that was talked back is exactly the one
 * worth being able to look up later.
 */
export async function resumeStripeSubscription(
  subscriptionId: string,
): Promise<Subscription> {
  // A cancellation set on a given date (from the Dashboard, or a fixed-term
  // contract) lives in `cancel_at` alone, which `cancel_at_period_end: false`
  // leaves in place. Read which kind it is and clear that one.
  const current = await stripe.subscriptions.retrieve(subscriptionId);
  const stripeSubscription = await stripe.subscriptions.update(
    subscriptionId,
    current.cancel_at_period_end
      ? { cancel_at_period_end: false }
      : { cancel_at: "" },
  );
  return syncArgosSubscriptionFromStripe(stripeSubscription);
}

/**
 * Check if a subscription status is one we can charge additional screenshots
 * for.
 */
function checkIsBillableStatus(status: Subscription["status"]): boolean {
  return status === "active" || status === "past_due";
}

/**
 * What a subscription that fell behind on payment owes: the unpaid part of its
 * latest invoice, the one whose failed payment moved it to `past_due` or
 * `unpaid`. Null for any other status.
 *
 * Best effort: the amount completes a status notification, which must still go
 * out when Stripe cannot tell it.
 */
async function getAmountDue(
  subscription: Pick<Subscription, "status" | "stripeSubscriptionId">,
): Promise<AmountDue | null> {
  const { status, stripeSubscriptionId } = subscription;
  if ((status !== "past_due" && status !== "unpaid") || !stripeSubscriptionId) {
    return null;
  }
  try {
    const { latest_invoice: invoice } = await stripe.subscriptions.retrieve(
      stripeSubscriptionId,
      { expand: ["latest_invoice"] },
    );
    if (!invoice || typeof invoice === "string") {
      return null;
    }
    return {
      amount: invoice.amount_remaining / 100,
      currency: invoice.currency,
    };
  } catch (error) {
    captureException(error);
    return null;
  }
}

/**
 * End the trial period of a subscription immediately.
 */
async function endStripeTrial(
  argosSubscription: Subscription,
  trialingStripeSubscription: Stripe.Subscription,
): Promise<Subscription> {
  invariant(
    argosSubscription.stripeSubscriptionId,
    "not a stripe subscription",
  );
  // The webhook that marks the payment method filled, which let usage get
  // here, can land before the one that turns tax on: the invoice the trial
  // opens now must not be the untaxed one.
  await enablePendingAutomaticTax(trialingStripeSubscription);
  const stripeSubscription = await stripe.subscriptions.update(
    argosSubscription.stripeSubscriptionId,
    { trial_end: "now" },
  );
  // Ending a trial opens a new Stripe billing period. `startDate` is synced
  // from `current_period_start`, which resets the included screenshots so the
  // screenshots consumed during the trial are not counted against the first
  // billed period. The status change is announced by the caller, outside the
  // lock.
  return updateArgosSubscriptionFromStripe(
    argosSubscription,
    stripeSubscription,
    { notifyStatusUpdate: false },
  );
}

/**
 * End the trial period of an account that went over its included `usage`.
 * Stripe never bills the usage consumed during a trial period, so ending the
 * trial is the only way to make the additional usage billable.
 *
 * Returns `false` when the trial can't be ended, meaning the usage must stay
 * blocked.
 */
export async function endTrialToUnlockUsage(
  account: Account,
  usage: "screenshots" | "test_minutes" = "screenshots",
): Promise<boolean> {
  const manager = account.$getSubscriptionManager();
  const subscription = await manager.getActiveSubscription();

  if (!subscription) {
    return false;
  }

  // Cheap pre-checks on the memoized row, to avoid acquiring the lock for
  // builds that can't convert anyway. They are re-validated on a fresh row
  // inside the lock.
  if (subscription.provider !== "stripe" || !subscription.paymentMethodFilled) {
    return false;
  }

  try {
    const { unlocked, synced } = await redisLock.acquire(
      ["endStripeTrial", subscription.id],
      async () => {
        // Read the subscription again inside the lock: a concurrent build may
        // have converted the trial, and the caller holds a memoized row that
        // can be stale. Every guard below is evaluated on this fresh row.
        const freshSubscription = await Subscription.query()
          .findById(subscription.id)
          .throwIfNotFound();

        if (freshSubscription.status !== "trialing") {
          // The trial is already over, the build that converted it owns the
          // notifications. Usage is billable again only if the subscription
          // is still one we can charge, a canceled or unpaid one must keep
          // the build blocked.
          return {
            unlocked: checkIsBillableStatus(freshSubscription.status),
            synced: null,
          };
        }

        // Without a payment method we have no way to bill the additional
        // screenshots, so the trial can't be converted.
        if (
          freshSubscription.provider !== "stripe" ||
          !freshSubscription.paymentMethodFilled
        ) {
          return { unlocked: false, synced: null };
        }

        invariant(
          freshSubscription.stripeSubscriptionId,
          "stripe subscriptions have a stripeSubscriptionId",
        );

        // Stripe is the source of truth: if a previous attempt ended the
        // trial but failed before syncing it back (lock timeout, crash), or
        // if the trial reached its natural end and the webhook has not landed
        // yet, the subscription must be synced, not ended again.
        const stripeSubscription = await stripe.subscriptions.retrieve(
          freshSubscription.stripeSubscriptionId,
        );

        // Notifications are deferred to after the lock: they involve Discord,
        // a transaction and a job publish, none of which should extend the
        // lock hold, budgeted for the Stripe calls only.
        const synced =
          stripeSubscription.status === "trialing"
            ? await endStripeTrial(freshSubscription, stripeSubscription)
            : await updateArgosSubscriptionFromStripe(
                freshSubscription,
                stripeSubscription,
                { notifyStatusUpdate: false },
              );

        return { unlocked: checkIsBillableStatus(synced.status), synced };
      },
      // The task can run three Stripe calls, keep the timeout well clear of
      // third-party latency: past it, the lock rejects while the task keeps
      // running, and the conversion would be reported as a failure.
      { timeout: 60000 },
    );

    if (synced) {
      // The fresh row said "trialing", so whatever the trial ended into, the
      // transition has never been announced. A transient failure here must
      // not fail the build that triggered the conversion.
      await Promise.all([
        getAmountDue(synced)
          .then((amountDue) =>
            notifySubscriptionStatusUpdate({
              provider: "stripe",
              status: synced.status,
              previousStatus: "trialing",
              account,
              amountDue,
            }),
          )
          .catch((error) => captureException(error)),
        synced.status === "active"
          ? notifyTrialEnded({ account, subscription: synced, usage }).catch(
              (error) => captureException(error),
            )
          : null,
      ]);
    }

    return unlocked;
  } catch (error) {
    // Deterministic errors (unmapped Stripe product, malformed price
    // metadata, deleted subscription) would fail open on every build,
    // silently granting unlimited unbilled usage: surface them instead.
    if (error instanceof NotFoundError || error instanceof z.ZodError) {
      throw error;
    }
    // The conversion is best effort: a Stripe or Redis outage must not take
    // build creation down. Let the build through, the usage stays on the free
    // trial pricing and the next build retries the conversion.
    captureException(error, { extra: { accountId: account.id } });
    return true;
  }
}

/**
 * Tell the account billing users that their trial has been converted by this
 * usage, they are now being charged for it.
 */
async function notifyTrialEnded(input: {
  account: Account;
  subscription: Subscription;
  usage: "screenshots" | "test_minutes";
}): Promise<void> {
  const { account, subscription, usage } = input;
  // The account's subscription manager memoized the pre-conversion
  // subscription, so the plan and the quota are resolved from the fresh row
  // instead of going through the manager.
  const [plan, recipients] = await Promise.all([
    subscription.$relatedQuery("plan"),
    account.$getUserIdsWithPermission("billing"),
  ]);
  invariant(plan, "Plan not found");

  if (recipients.length === 0) {
    return;
  }

  await sendNotification({
    type: "trial_ended",
    data: {
      accountName: account.name,
      accountSlug: account.slug,
      planName: plan.displayName,
      includedScreenshots:
        subscription.includedScreenshots ?? plan.includedScreenshots,
      includedTestMinutes:
        usage === "test_minutes"
          ? (subscription.includedTestMinutes ?? plan.includedTestMinutes)
          : null,
    },
    recipients,
  });
}

async function getArgosSubscriptionFromStripeSubscriptionId(
  stripeSubscriptionId: string,
) {
  const subscription = await Subscription.query().findOne({
    stripeSubscriptionId,
  });
  return subscription ?? null;
}

/**
 * Get Stripe prices for the default team plan.
 */
async function getDefaultTeamPlanItems(
  plan: Plan,
): Promise<{ price: string; quantity?: number }[]> {
  invariant(
    plan.stripeProductId,
    `"stripeProductId" is empty on plan ${plan.id}`,
  );

  const ids = [
    plan.stripeProductId,
    config.get("stripe.screenshotProductId"),
    config.get("stripe.storybookScreenshotProductId"),
    config.get("stripe.testMinuteProductId"),
  ];
  const products = await stripe.products.list({
    ids,
    expand: ["data.default_price"],
  });
  return ids.map((id) => {
    const product = products.data.find((product) => product.id === id);
    invariant(product, `stripe product not found (id: ${id})`);

    const defaultPrice = product.default_price;
    invariant(defaultPrice, `stripe default price not found (id: ${id})`);
    invariant(
      typeof defaultPrice !== "string",
      `stripe default price is a string (id: ${id})`,
    );
    if (defaultPrice.recurring?.usage_type !== "metered") {
      return { price: defaultPrice.id, quantity: 1 };
    }
    return { price: defaultPrice.id };
  });
}

/**
 * Check if a usage-based subscription is incomplete.
 * Meaning some information are missing to be able to use it.
 *
 * This is what backfills a column added after the fact: usage is reported on
 * every build, so a row missing anything re-syncs itself the next time the
 * account uploads, without a script to run. A subscription whose price Stripe
 * cannot state — one billed by tiers — stays incomplete and re-syncs on every
 * build, which is already true of one whose metadata we cannot read.
 */
function checkIsUsageBasedSubscriptionIncomplete(
  subscription: Subscription,
): boolean {
  return (
    subscription.includedScreenshots === null ||
    subscription.additionalScreenshotPrice === null ||
    subscription.currency === null ||
    subscription.flatPrice === null
  );
}

/**
 * Whether our row holds the billing period Stripe is in. It does not until the
 * webhook of a renewal lands, or when Stripe moved the billing date.
 */
function checkIsBillingPeriodSynced(
  subscription: Subscription,
  stripeSubscription: Stripe.Subscription,
): boolean {
  const planItem = getPlanItemFromStripeSubscription(stripeSubscription);
  return (
    subscription.currentPeriodEndDate !== null &&
    new Date(subscription.currentPeriodEndDate).getTime() ===
      planItem.current_period_end * 1000
  );
}

/**
 * Read the Stripe subscription of an account on a usage-based plan, and sync
 * its prices and its billing period when our row lacks them or is behind. Usage
 * is counted after it: they decide which screenshots count, and against what.
 *
 * The status is left to the webhook, which compares it with our row to announce
 * a change.
 *
 * Null when the account is not billed through Stripe.
 */
export async function syncStripeBillingPeriod(
  account: Account,
): Promise<Stripe.Subscription | null> {
  const subscription = await account
    .$getSubscriptionManager()
    .getActiveSubscription();

  if (!subscription || subscription.provider !== "stripe") {
    return null;
  }

  invariant(
    subscription.stripeSubscriptionId,
    "A Stripe subscription has no stripeSubscriptionId",
  );
  const stripeSubscription = await stripe.subscriptions.retrieve(
    subscription.stripeSubscriptionId,
  );

  if (
    checkIsUsageBasedSubscriptionIncomplete(subscription) ||
    !checkIsBillingPeriodSynced(subscription, stripeSubscription)
  ) {
    await subscription
      .$query()
      .patchAndFetch(
        await getPriceInfosFromStripeSubscription(stripeSubscription),
      );
  }

  return stripeSubscription;
}

/** What the events of test minutes are named: a meter's name never changes. */
export const TEST_MINUTES_METER = "test_minutes";

/** Send Stripe the usage of an account over its current billing period. */
export async function updateStripeUsage(input: {
  account: Account;
  stripeSubscription: Stripe.Subscription;
  screenshots: { all: number; neutral: number; storybook: number };
  includedScreenshots: number;
}): Promise<void> {
  const { account, stripeSubscription, screenshots, includedScreenshots } =
    input;
  const manager = account.$getSubscriptionManager();
  const [subscription, period, testMinutes] = await Promise.all([
    manager.getActiveSubscription(),
    manager.getCurrentPeriod(),
    manager.getAdditionalTestMinutes(),
  ]);
  invariant(subscription, "Usage was counted without an active subscription");

  try {
    // At second precision, and inside the period the usage was counted over: it
    // can close in the meantime, and Stripe would bill its usage a second time
    // in the period that opens.
    const timestamp = Math.min(
      Math.ceil(Date.now() / 1000),
      Math.ceil(period.endDate.getTime() / 1000) - 1,
    );

    const stripeCustomerId = stripeSubscription.customer;
    invariant(
      typeof stripeCustomerId === "string",
      "The Stripe subscription was read with its customer expanded",
    );

    const additional = computeAdditionalScreenshots({
      included: includedScreenshots,
      neutral: screenshots.neutral,
      storybook: screenshots.storybook,
    });

    // Each meter keeps the last value it got over the period.
    const usages = [
      { meter: "screenshots", value: additional.neutral },
      { meter: "storybook_screenshots", value: additional.storybook },
    ];
    if (subscription.additionalTestMinutePrice !== null) {
      usages.push({ meter: TEST_MINUTES_METER, value: testMinutes.count });
    }
    await Promise.all(
      usages.map(({ meter, value }) =>
        stripe.billing.meterEvents.create({
          event_name: meter,
          timestamp,
          payload: {
            stripe_customer_id: stripeCustomerId,
            value: String(value),
          },
        }),
      ),
    );

    await subscription.$query().patch({
      usageUpdatedAt: new Date(timestamp * 1000).toISOString(),
    });
  } catch (error) {
    throw new Error("Error while updating stripe usage", {
      cause: error,
    });
  }
}

/**
 * Get the reference Pro plan used for subscription.
 */
export async function getStripeProPlanOrThrow(): Promise<Plan> {
  const plan = await Plan.query().findOne({
    name: "pro",
    usageBased: true,
    // We have a legacy Pro plan that includes 15K
    includedScreenshots: 35000,
  });

  if (!plan) {
    throw new Error("Pro plan not found in database");
  }

  return plan;
}

/**
 * Every subscription of a customer that is not canceled, across pages: a
 * customer reused for many teams' trials can have more than the ten of a
 * single page.
 */
function listCustomerSubscriptions(
  customerId: string,
  params?: Omit<Stripe.SubscriptionListParams, "customer" | "limit">,
): Promise<Stripe.Subscription[]> {
  return stripe.subscriptions
    .list({ ...params, customer: customerId, limit: 100 })
    .autoPagingToArray({ limit: 10000 });
}

async function updateSubscriptionsFromCustomer(
  customerId: string,
  options?: { allowNotFound?: boolean },
): Promise<void> {
  const stripeSubscriptions = await listCustomerSubscriptions(customerId, {
    expand: ["data.customer"],
  });

  for (const stripeSubscription of stripeSubscriptions) {
    const argosSubscription =
      await getArgosSubscriptionFromStripeSubscriptionId(stripeSubscription.id);
    if (!argosSubscription) {
      if (options?.allowNotFound) {
        continue;
      } else {
        throw new Error(
          `no Argos subscription found for Stripe subscription id ${stripeSubscription.id}`,
        );
      }
    }
    await updateArgosSubscriptionFromStripe(
      argosSubscription,
      stripeSubscription,
    );
  }
}

async function updateArgosSubscriptionFromStripe(
  argosSubscription: Subscription,
  stripeSubscription: Stripe.Subscription,
  options?: {
    /**
     * Set to false when the caller announces the status change itself, to
     * keep the notification out of a lock's critical section.
     */
    notifyStatusUpdate?: boolean;
  },
): Promise<Subscription> {
  const notifyStatusUpdate = options?.notifyStatusUpdate ?? true;
  const data = await getArgosSubscriptionDataFromStripe(stripeSubscription);
  // A trial that gains a payment method without changing status: the team is
  // still trialing, but it will now convert to paid instead of being canceled
  // at the end of the trial.
  const paymentMethodAddedDuringTrial =
    data.status === "trialing" &&
    argosSubscription.status === "trialing" &&
    data.paymentMethodFilled &&
    !argosSubscription.paymentMethodFilled;
  const [updatedSubscription] = await Promise.all([
    argosSubscription.$query().patchAndFetch(data),
    (async () => {
      if (notifyStatusUpdate && data.status !== argosSubscription.status) {
        const account = await Account.query()
          .findById(argosSubscription.accountId)
          .throwIfNotFound();
        const amountDue = await getAmountDue(data);
        await notifySubscriptionStatusUpdate({
          provider: "stripe",
          status: getNotifiedStatus({
            status: data.status,
            previousStatus: argosSubscription.status,
            stripeSubscription,
          }),
          previousStatus: argosSubscription.status,
          account,
          amountDue,
        });
      } else if (notifyStatusUpdate && paymentMethodAddedDuringTrial) {
        const account = await Account.query()
          .findById(argosSubscription.accountId)
          .throwIfNotFound();
        await notifyPaymentMethodAdded({ provider: "stripe", account });
      }
    })(),
    // A cancellation called off takes the staff follow-up with it: if the team
    // cancels again, nobody has written to it about that one yet.
    argosSubscription.endDate !== null && data.endDate === null
      ? TeamOutreach.query().delete().where({
          subscriptionId: argosSubscription.id,
          type: "cancellation",
        })
      : null,
  ]);
  return updatedSubscription;
}

export async function handleStripeEvent({
  data,
  type,
}: Pick<Stripe.Event, "data" | "type">): Promise<void> {
  // Every invoice or credit-note event is only a signal to re-read the
  // invoice from the API, never a payload to trust: Stripe guarantees no
  // delivery order and retries for days, so a payload is a snapshot of
  // unknown age — and it embeds at most ten invoice lines anyway. Handling
  // the whole families by prefix also keeps an over-ticked event type on the
  // dashboard endpoint from landing in the throwing default case below.
  //
  // The endpoint needs at least: invoice.created, invoice.updated,
  // invoice.finalized, invoice.paid, invoice.voided,
  // invoice.marked_uncollectible, invoice.deleted, credit_note.created,
  // credit_note.updated, credit_note.voided, charge.refunded,
  // refund.created, refund.updated, refund.failed.
  if (type === "invoice.deleted") {
    const invoice = data.object as Stripe.Invoice;
    if (invoice.id) {
      await deleteStripeInvoice(invoice.id);
    }
    return;
  }
  if (type.startsWith("invoice.")) {
    const invoice = data.object as Stripe.Invoice;
    // An `invoice.upcoming` preview has no id, and nothing to mirror.
    if (invoice.id) {
      await refreshStripeInvoice(invoice.id);
    }
    return;
  }
  if (type.startsWith("credit_note.")) {
    const creditNote = data.object as Stripe.CreditNote;
    const invoiceId =
      typeof creditNote.invoice === "string"
        ? creditNote.invoice
        : creditNote.invoice?.id;
    if (invoiceId) {
      await refreshStripeInvoice(invoiceId);
    }
    return;
  }
  if (
    type.startsWith("refund.") ||
    type === "charge.refunded" ||
    type === "charge.refund.updated"
  ) {
    const object = data.object as Stripe.Refund | Stripe.Charge;
    const paymentIntent = object.payment_intent;
    // A charge made without a PaymentIntent predates invoice payments; the
    // nightly sweep still catches its refund within its window.
    if (paymentIntent) {
      await refreshStripeInvoicesPaidBy(
        typeof paymentIntent === "string" ? paymentIntent : paymentIntent.id,
      );
    }
    return;
  }

  switch (type) {
    case "payment_method.attached": {
      const paymentMethod = data.object as Stripe.PaymentMethod;
      invariant(
        typeof paymentMethod.customer === "string",
        "customer is not a string",
      );
      // Before the sync marks the payment method filled, which lets usage end
      // the trial: the invoice that opens must already be taxed.
      await enableCustomerPendingAutomaticTax(paymentMethod.customer);
      await updateSubscriptionsFromCustomer(paymentMethod.customer, {
        // This event can be sent before the subscription is created in Argos.
        allowNotFound: true,
      });
      return;
    }
    case "customer.deleted": {
      const customer = data.object as Stripe.Customer;

      await Account.query()
        .where({ stripeCustomerId: customer.id })
        .patch({ stripeCustomerId: null });

      return;
    }
    case "customer.updated": {
      const customer = data.object as Stripe.Customer;
      // An address or a default payment method can give Stripe the location
      // a subscription created without tax waits for.
      await enableCustomerPendingAutomaticTax(customer.id);
      // Only update from customer if the "default_payment_method" changes,
      // for everything else we will get a "customer.subscription.updated".
      if (
        data.previous_attributes &&
        "invoice_settings" in data.previous_attributes &&
        data.previous_attributes.invoice_settings &&
        "default_payment_method" in data.previous_attributes.invoice_settings
      ) {
        await updateSubscriptionsFromCustomer(customer.id);
      }
      return;
    }

    case "checkout.session.completed": {
      const session = data.object as Stripe.Checkout.Session;

      const { accountId, subscriberId } =
        getClientReferenceIdFromSession(session);

      const stripeCustomerId = getCustomerIdFromSession(session);

      // A checkout finished after its account was deleted must not revive it.
      const account = await Account.query()
        .findById(accountId)
        .whereNull("deletedAt")
        .throwIfNotFound();

      if (account.stripeCustomerId !== stripeCustomerId) {
        await account.$clone().$query().patch({ stripeCustomerId });
      }

      await createArgosSubscriptionFromCheckoutSession({
        account,
        subscriberId,
        session,
        stripe,
      });

      return;
    }
    case "customer.subscription.updated": {
      const eventStripeSubscription = data.object;
      invariant(
        eventStripeSubscription.object === "subscription",
        "not a subscription",
      );
      // Get a fresh subscription to be sure it's not the cached one.
      const [argosSubscription, stripeSubscription] = await Promise.all([
        getArgosSubscriptionFromStripeSubscriptionId(
          eventStripeSubscription.id,
        ),
        stripe.subscriptions.retrieve(eventStripeSubscription.id),
      ]);
      invariant(
        argosSubscription,
        `no Argos subscription found for Stripe subscription id ${stripeSubscription.id}`,
      );

      // Ending the trial opened its first paid invoice with the tax setting
      // the subscription had, so one still waiting for tax was billed without.
      // Turning tax on now only fixes the next invoices: this one has to be
      // corrected by hand.
      if (
        data.previous_attributes &&
        "status" in data.previous_attributes &&
        data.previous_attributes.status === "trialing" &&
        stripeSubscription.status !== "canceled" &&
        checkIsAutomaticTaxPending(stripeSubscription)
      ) {
        captureException(
          new Error("Trial converted without tax: no customer location"),
          {
            extra: {
              accountId: argosSubscription.accountId,
              stripeSubscriptionId: stripeSubscription.id,
              latestInvoiceId: stripeSubscription.latest_invoice,
            },
          },
        );
      }

      // A payment method set on the subscription itself locates the customer
      // too. Before the sync, as on "payment_method.attached".
      await enablePendingAutomaticTax(stripeSubscription);

      await Promise.all([
        updateArgosSubscriptionFromStripe(
          argosSubscription,
          stripeSubscription,
        ),
        (async () => {
          const hasCancelScheduledUpdate = Boolean(
            data.previous_attributes &&
            "cancel_at" in data.previous_attributes &&
            !data.previous_attributes.cancel_at &&
            stripeSubscription.cancel_at,
          );
          const hasCancellationFeedbackUpdated = hasCancellationFeedbackUpdate(
            data.previous_attributes,
          );

          if (hasCancelScheduledUpdate || hasCancellationFeedbackUpdated) {
            const account = await Account.query()
              .findById(argosSubscription.accountId)
              .throwIfNotFound();
            await notifySubscriptionStatusUpdate({
              provider: "stripe",
              previousStatus: argosSubscription.status,
              status: "cancel_scheduled",
              account,
              cancelReason: getCancelReason(stripeSubscription),
            });
          }
        })(),
      ]);
      return;
    }

    case "customer.subscription.deleted": {
      const stripeSubscription = data.object as Stripe.Subscription;
      const argosSubscription =
        await getArgosSubscriptionFromStripeSubscriptionId(
          stripeSubscription.id,
        );
      // Subscription can be null in case the team as been deleted
      if (!argosSubscription) {
        return;
      }
      const status = "canceled";
      await Promise.all([
        // The end date too: a subscription stopped on the spot, by a failed
        // payment or from the Dashboard, was never scheduled to end, so no
        // earlier update carried one.
        argosSubscription.$query().patch({
          status,
          ...getCancellationDataFromStripe(stripeSubscription),
        }),
        (async () => {
          const account = await Account.query()
            .findById(argosSubscription.accountId)
            .throwIfNotFound();
          await notifySubscriptionStatusUpdate({
            provider: "stripe",
            previousStatus: argosSubscription.status,
            status: getNotifiedStatus({
              status,
              previousStatus: argosSubscription.status,
              stripeSubscription,
            }),
            account,
            cancelReason: getCancelReason(stripeSubscription),
          });
        })(),
      ]);
      return;
    }

    default: {
      throw new Error(`Unhandled event type ${type}`);
    }
  }
}

/** How long the trial a team takes out on its own lasts. */
export const TRIAL_DAYS = 14;

/**
 * Get Stripe subscription data common to all subscriptions.
 */
function getSubscriptionData(args: {
  accountId: string;
  subscriberId: string;
  /** Length of the trial the subscription opens on, null for none. */
  trialDays: number | null;
}) {
  return {
    ...(args.trialDays !== null
      ? {
          trial_settings: {
            end_behavior: { missing_payment_method: "cancel" as const },
          },
          trial_period_days: args.trialDays,
        }
      : {}),
    metadata: {
      accountId: args.accountId,
      subscriberId: args.subscriberId,
    },
  } satisfies Partial<Stripe.SubscriptionCreateParams>;
}

/**
 * Stripe Tax is active on the account, but it only taxes the objects created
 * with it enabled: a subscription or checkout session without it is billed
 * the bare price, whatever the customer's country.
 */
const AUTOMATIC_TAX = { enabled: true } as const;

/**
 * Flags a subscription created without tax because its customer had no
 * location yet. Only flagged subscriptions are switched on later, so the ones
 * created before tax was enabled are left for the Dashboard.
 */
const AUTOMATIC_TAX_PENDING_KEY = "automaticTaxPending";

function checkIsTaxLocationError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "customer_tax_location_invalid"
  );
}

/**
 * Create a subscription that Stripe taxes.
 *
 * Stripe refuses to enable tax for a customer it can't locate, which is every
 * trial opened server side from an email alone. That subscription is created
 * untaxed and flagged instead: `enablePendingAutomaticTax` turns tax on once a
 * card or an address locates the customer, before the first paid invoice.
 */
async function createTaxedStripeSubscription(
  params: Stripe.SubscriptionCreateParams,
): Promise<Stripe.Subscription> {
  try {
    return await stripe.subscriptions.create({
      ...params,
      automatic_tax: AUTOMATIC_TAX,
    });
  } catch (error) {
    if (!checkIsTaxLocationError(error)) {
      throw error;
    }
    return stripe.subscriptions.create({
      ...params,
      metadata: { ...params.metadata, [AUTOMATIC_TAX_PENDING_KEY]: "true" },
    });
  }
}

function checkIsAutomaticTaxPending(
  stripeSubscription: Stripe.Subscription,
): boolean {
  return Boolean(
    stripeSubscription.metadata[AUTOMATIC_TAX_PENDING_KEY] &&
    !stripeSubscription.automatic_tax.enabled,
  );
}

/**
 * Turn tax on for a subscription created without it, if Stripe can now locate
 * its customer. Otherwise it stays flagged, for the next card or address
 * change to try again.
 */
async function enablePendingAutomaticTax(
  stripeSubscription: Stripe.Subscription,
): Promise<void> {
  if (!checkIsAutomaticTaxPending(stripeSubscription)) {
    return;
  }
  try {
    await stripe.subscriptions.update(stripeSubscription.id, {
      automatic_tax: AUTOMATIC_TAX,
      // An empty value deletes the key.
      metadata: { [AUTOMATIC_TAX_PENDING_KEY]: "" },
    });
  } catch (error) {
    if (!checkIsTaxLocationError(error)) {
      throw error;
    }
  }
}

async function enableCustomerPendingAutomaticTax(
  customerId: string,
): Promise<void> {
  const stripeSubscriptions = await listCustomerSubscriptions(customerId);
  await Promise.all(stripeSubscriptions.map(enablePendingAutomaticTax));
}

/**
 * Open a trial of the Pro plan for a team, server side rather than through
 * checkout, and record it.
 */
export async function createStripeTrialSubscription(args: {
  teamAccount: Account;
  subscriberId: string;
  stripeCustomerId: string;
  days: number;
}): Promise<Subscription> {
  const { teamAccount, subscriberId, stripeCustomerId, days } = args;
  const plan = await getStripeProPlanOrThrow();
  const items = await getDefaultTeamPlanItems(plan);
  const stripeSubscription = await createTaxedStripeSubscription({
    customer: stripeCustomerId,
    items,
    ...getSubscriptionData({
      trialDays: days,
      accountId: teamAccount.id,
      subscriberId,
    }),
  });
  return createArgosSubscriptionFromStripe({
    stripeSubscription,
    account: teamAccount,
    subscriberId,
  });
}

/**
 * Push back the end of a running trial by `days` days.
 *
 * Read off Stripe rather than our row: the extension is added to the end
 * Stripe holds, which a webhook still in flight may not have written yet.
 */
export async function extendStripeTrial(args: {
  stripeSubscriptionId: string;
  days: number;
}): Promise<Subscription> {
  const { stripeSubscriptionId, days } = args;
  const current = await stripe.subscriptions.retrieve(stripeSubscriptionId);
  invariant(
    current.status === "trialing" && current.trial_end,
    `Stripe subscription ${stripeSubscriptionId} is not trialing`,
  );
  const stripeSubscription = await stripe.subscriptions.update(
    stripeSubscriptionId,
    {
      trial_end: current.trial_end + days * 24 * 60 * 60,
      proration_behavior: "none",
    },
  );
  return syncArgosSubscriptionFromStripe(stripeSubscription);
}

/**
 * Create the Stripe checkout session, used for Team subscription.
 */
export async function createStripeCheckoutSession(args: {
  plan: Plan;
  teamAccount: Account;
  trial: boolean;
  subscriberAccount: Account;
  successUrl: string;
  cancelUrl: string;
}): Promise<Stripe.Response<Stripe.Checkout.Session>> {
  const { plan, teamAccount, trial, subscriberAccount, successUrl, cancelUrl } =
    args;
  invariant(
    subscriberAccount.userId,
    "Subscriber account must be a user account",
  );

  const manager = teamAccount.$getSubscriptionManager();

  const [activeSubscription, items] = await Promise.all([
    manager.getActiveSubscription(),
    getDefaultTeamPlanItems(plan),
  ]);

  invariant(!activeSubscription, "account already has an active subscription");

  return stripe.checkout.sessions.create({
    line_items: items,
    subscription_data: getSubscriptionData({
      trialDays: trial ? TRIAL_DAYS : null,
      accountId: teamAccount.id,
      subscriberId: subscriberAccount.userId,
    }),
    mode: "subscription",
    client_reference_id: encodeStripeClientReferenceId({
      accountId: teamAccount.id,
      subscriberId: subscriberAccount.userId,
    }),
    success_url: successUrl,
    cancel_url: cancelUrl,
    payment_method_collection: trial ? "if_required" : "always",
    automatic_tax: AUTOMATIC_TAX,
    // Asked even for a trial taken without a card: the address is what Stripe
    // Tax locates the customer by, and a VAT number makes an EU sale a
    // reverse charge.
    billing_address_collection: "required",
    tax_id_collection: { enabled: true },
    ...(await getCheckoutCustomerParams(teamAccount)),
  });
}

/**
 * The customer a team's checkout bills, with what it enters there (billing
 * address, legal name, VAT number) saved on it. Stripe requires both updates to
 * collect a VAT number for an existing customer.
 *
 * Trials opened server side reuse their owner's customer, found by email, for
 * every team the owner creates. A customer that also bills another team is
 * left alone: Stripe taxes the checkout at the address saved on the customer,
 * which would be the other team's. Without a customer, the checkout creates one
 * for this team, which the "checkout.session.completed" webhook records on it.
 */
async function getCheckoutCustomerParams(
  teamAccount: Account,
): Promise<
  Pick<Stripe.Checkout.SessionCreateParams, "customer" | "customer_update">
> {
  const customerId = teamAccount.stripeCustomerId;
  if (!customerId) {
    return {};
  }
  const [otherTeam, stripeSubscriptions] = await Promise.all([
    Account.query()
      .where({ stripeCustomerId: customerId })
      .whereNotNull("teamId")
      .whereNot("id", teamAccount.id)
      .first(),
    listCustomerSubscriptions(customerId),
  ]);
  const shared =
    Boolean(otherTeam) ||
    stripeSubscriptions.some(
      (subscription) => subscription.metadata["accountId"] !== teamAccount.id,
    );
  if (shared) {
    return {};
  }
  return {
    customer: customerId,
    customer_update: { address: "auto", name: "auto" },
  };
}

async function getCustomerByEmail(
  email: string,
): Promise<Stripe.Customer | null> {
  const customers = await stripe.customers.list({ email });
  const first = customers.data[0];
  if (first) {
    return first;
  }

  return null;
}

async function getOrCreateCustomerByEmail(
  email: string,
): Promise<Stripe.Customer> {
  const existingCustomer = await getCustomerByEmail(email);
  if (existingCustomer) {
    return existingCustomer;
  }
  return stripe.customers.create({ email });
}

export async function getCustomerIdFromUserAccount(
  userAccount: Account,
): Promise<string | null> {
  if (userAccount.stripeCustomerId) {
    return userAccount.stripeCustomerId;
  }

  const user = await userAccount
    .$relatedQuery("user")
    .first()
    .throwIfNotFound();

  if (!user.email) {
    return null;
  }

  const stripeCustomer = await getOrCreateCustomerByEmail(user.email);
  return stripeCustomer.id;
}
