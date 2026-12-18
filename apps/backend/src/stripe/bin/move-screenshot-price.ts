#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import { Plan, Subscription } from "@/database/models";

import { type Stripe, stripe } from "..";

/**
 * Moves self-serve subscriptions off the two monthly list prices of extra
 * screenshots, to the new prices passed on the command line (ARG-589).
 *
 * It runs as two processes, since one may hold a Stripe key or a production
 * database, never both (`assertSafeDataTarget`):
 *
 * 1. With `ARGOS_TARGET=prod-ro` and no Stripe key, `--export <file>` writes
 *    the Argos plan and account of every Stripe subscription.
 * 2. With the Stripe key and no production database,
 *    `--argos <file> --usd <price> --eur <price>` prints what it would move and
 *    skip. `--live` moves them, then sends each one's usage again (see
 *    `resendLastUsage`).
 *
 * Running it again moves what is left on an old price; usage is sent again only
 * for what that run moved.
 */

const OLD_PRICES = {
  usd: "price_1S6GCVHOD9RpIFZdAAS032Z3",
  eur: "price_1SzckbHOD9RpIFZdDQiqG6YT",
} as const;

/**
 * Enterprise plan products on Stripe: "Enterprise Plan (monthly)" and the
 * yearly one. Enterprise prices are backed by contracts and never move, even
 * when a subscription bills extra screenshots on a list price.
 */
const ENTERPRISE_PRODUCT_IDS = new Set([
  "prod_PBY6IqMT6TbTTW",
  "prod_R0HvA7mzcdMxoE",
]);

const NEW_UNIT_AMOUNT_DECIMAL = "0.3";

const MOVED_STATUSES = ["active", "trialing", "past_due"] as const;

type Currency = keyof typeof OLD_PRICES;

const { values } = parseArgs({
  options: {
    usd: { type: "string" },
    eur: { type: "string" },
    live: { type: "boolean", default: false },
    export: { type: "string" },
    argos: { type: "string" },
  },
});

const ArgosSubscriptionsSchema = z.record(
  z.string(),
  z.object({
    account: z.string(),
    plan: z.string(),
    enterprise: z.boolean(),
  }),
);

type ArgosSubscriptions = z.infer<typeof ArgosSubscriptionsSchema>;

async function exportArgosSubscriptions(path: string) {
  const subscriptions = await Subscription.query()
    .where("provider", "stripe")
    .whereNotNull("stripeSubscriptionId")
    .withGraphFetched("[plan, account]");
  const exported: ArgosSubscriptions = {};
  for (const { id, stripeSubscriptionId, plan, account } of subscriptions) {
    invariant(stripeSubscriptionId, `Subscription ${id} has no Stripe id`);
    exported[stripeSubscriptionId] = {
      account: account.slug,
      plan: plan.name,
      enterprise: Plan.checkIsEnterprisePlan(plan),
    };
  }
  writeFileSync(path, JSON.stringify(exported, null, 2));
  console.log(
    `${subscriptions.length} Stripe subscriptions written to ${path}`,
  );
}

if (values.export) {
  await exportArgosSubscriptions(values.export);
  // The database pool would hold the process open otherwise.
  process.exit(0);
}

invariant(values.argos, "Pass the file written by --export: --argos <file>");
invariant(values.usd && values.eur, "Pass the new prices: --usd and --eur");

const argos = ArgosSubscriptionsSchema.parse(
  JSON.parse(readFileSync(values.argos, "utf8")),
);

const NEW_PRICES: Record<Currency, string> = {
  usd: values.usd,
  eur: values.eur,
};

const CURRENCIES = ["usd", "eur"] as const satisfies Currency[];

function getProductId(price: Stripe.Price): string {
  return typeof price.product === "string" ? price.product : price.product.id;
}

/**
 * The meter event usage relies on: Argos reports the running total of the
 * period's extra screenshots on every build, which only a meter keeping the
 * last value bills correctly.
 */
async function getScreenshotMeter(oldPrice: Stripe.Price) {
  const meterId = oldPrice.recurring?.meter;
  invariant(meterId, `${oldPrice.id} is not attached to a meter`);
  const meter = await stripe.billing.meters.retrieve(meterId);
  invariant(
    meter.default_aggregation.formula === "last",
    `Meter ${meter.id} aggregates with "${meter.default_aggregation.formula}", not "last": moving the price loses the usage reported before`,
  );
  return meter;
}

async function checkNewPrice(currency: Currency) {
  const [oldPrice, newPrice] = await Promise.all([
    stripe.prices.retrieve(OLD_PRICES[currency]),
    stripe.prices.retrieve(NEW_PRICES[currency]),
  ]);
  const checks: [boolean, string][] = [
    [newPrice.active, "is archived"],
    [newPrice.currency === currency, `is not in ${currency}`],
    [
      getProductId(newPrice) === getProductId(oldPrice),
      "is on another product",
    ],
    [
      newPrice.recurring?.meter === oldPrice.recurring?.meter,
      "is on another meter",
    ],
    [newPrice.recurring?.interval === "month", "is not monthly"],
    [newPrice.recurring?.interval_count === 1, "is not billed every month"],
    [newPrice.recurring?.usage_type === "metered", "is not metered"],
    [newPrice.metadata["type"] === "screenshot", "has no type: screenshot"],
    [newPrice.tax_behavior === "exclusive", "is not tax exclusive"],
    [
      newPrice.unit_amount_decimal?.toString() === NEW_UNIT_AMOUNT_DECIMAL,
      `is not ${NEW_UNIT_AMOUNT_DECIMAL}`,
    ],
  ];
  for (const [ok, problem] of checks) {
    invariant(ok, `The new ${currency} price ${newPrice.id} ${problem}`);
  }
  return oldPrice;
}

function getPlanItem(subscription: Stripe.Subscription) {
  const planItems = subscription.items.data.filter((item) => {
    const type = item.price.metadata["type"];
    return (
      type !== "addon" &&
      type !== "screenshot" &&
      type !== "storybook_screenshot"
    );
  });
  const [planItem] = planItems;
  invariant(
    planItem && planItems.length === 1,
    `${subscription.id} has ${planItems.length} plan items`,
  );
  return planItem;
}

type Decision =
  | { move: true; item: Stripe.SubscriptionItem }
  | { move: false; reason: string };

function decide(
  subscription: Stripe.Subscription,
  oldPriceId: string,
): Decision {
  const items = subscription.items.data.filter(
    (item) => item.price.id === oldPriceId,
  );
  const item = items[0];
  if (!item || items.length > 1) {
    return {
      move: false,
      reason: `${items.length} items on ${oldPriceId}`,
    };
  }
  const planItem = getPlanItem(subscription);
  if (ENTERPRISE_PRODUCT_IDS.has(getProductId(planItem.price))) {
    return { move: false, reason: "Enterprise plan on Stripe" };
  }
  const argosSubscription = argos[subscription.id];
  if (!argosSubscription) {
    return { move: false, reason: "no Argos subscription" };
  }
  if (argosSubscription.enterprise) {
    return { move: false, reason: "Enterprise plan on Argos" };
  }
  // A schedule rewrites the items at its next phase, undoing the move.
  if (subscription.schedule) {
    return { move: false, reason: "managed by a schedule, move it by hand" };
  }
  return { move: true, item };
}

function describe(subscription: Stripe.Subscription) {
  const argosSubscription = argos[subscription.id];
  const periodEnd = subscription.items.data[0]?.current_period_end;
  return {
    subscription: subscription.id,
    account: argosSubscription?.account ?? "?",
    plan: argosSubscription?.plan ?? "?",
    status: subscription.status,
    currency: subscription.currency,
    periodEnd: periodEnd
      ? new Date(periodEnd * 1000).toISOString().slice(0, 10)
      : "?",
  };
}

async function listSubscriptions(priceId: string) {
  const subscriptions: Stripe.Subscription[] = [];
  for (const status of MOVED_STATUSES) {
    for await (const subscription of stripe.subscriptions.list({
      price: priceId,
      status,
      limit: 100,
    })) {
      subscriptions.push(subscription);
    }
  }
  return subscriptions;
}

/**
 * The usage of a subscription moved mid-period is billed on its new price from
 * the swap: what was reported before stays on the old price, which bills
 * nothing. Argos reports the period's running total, so sending its last value
 * again, stamped after the swap, bills the whole period at the new price. A
 * team that builds again before the period ends does the same on its own; this
 * covers the teams that don't.
 */
async function resendLastUsage(args: {
  meter: Stripe.Billing.Meter;
  subscription: Stripe.Subscription;
  item: Stripe.SubscriptionItem;
  resendAt: number;
}) {
  const { meter, subscription, item, resendAt } = args;
  invariant(
    typeof subscription.customer === "string",
    `${subscription.id} came with its customer expanded`,
  );
  const { data } = await stripe.billing.meters.listEventSummaries(meter.id, {
    customer: subscription.customer,
    start_time: item.current_period_start,
    end_time: resendAt,
  });
  const summary = data[0];
  if (!summary) {
    return null;
  }
  // Stamped right after the swap rather than now, so a build reporting since
  // comes after it and keeps its higher total, aggregated yet or not.
  await stripe.billing.meterEvents.create({
    event_name: meter.event_name,
    timestamp: resendAt,
    payload: {
      stripe_customer_id: subscription.customer,
      value: String(summary.aggregated_value),
    },
  });
  return summary.aggregated_value;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const oldPrices = await Promise.all(CURRENCIES.map(checkNewPrice));
const [usdOldPrice] = oldPrices;
invariant(usdOldPrice, "USD price not loaded");
invariant(
  oldPrices.every((p) => p.recurring?.meter === usdOldPrice.recurring?.meter),
  "The old prices are on different meters",
);
const meter = await getScreenshotMeter(usdOldPrice);

const moves: {
  subscription: Stripe.Subscription;
  item: Stripe.SubscriptionItem;
  currency: Currency;
}[] = [];
const skipped: { subscription: Stripe.Subscription; reason: string }[] = [];

for (const currency of CURRENCIES) {
  for (const subscription of await listSubscriptions(OLD_PRICES[currency])) {
    const decision = decide(subscription, OLD_PRICES[currency]);
    if (decision.move) {
      moves.push({ subscription, item: decision.item, currency });
    } else {
      skipped.push({ subscription, reason: decision.reason });
    }
  }
}

console.log(`\nSkipped (${skipped.length}):`);
console.table(
  skipped.map(({ subscription, reason }) => ({
    ...describe(subscription),
    reason,
  })),
);

console.log(`\nMoved to $0.003 / €0.003 (${moves.length}):`);
console.table(moves.map(({ subscription }) => describe(subscription)));

if (!values.live) {
  console.log("\nDry run. Pass --live to move them.");
  process.exit(0);
}

const resends: Parameters<typeof resendLastUsage>[0][] = [];
for (const { subscription, item, currency } of moves) {
  const updated = await stripe.subscriptions.update(
    subscription.id,
    {
      items: [{ id: item.id, price: NEW_PRICES[currency] }],
      proration_behavior: "none",
    },
    { idempotencyKey: `arg-589-move-${subscription.id}-${item.id}` },
  );
  // Stripe's clock, not this machine's: an event stamped before the swap is
  // billed on the old price, so not at all.
  const swappedAt = Date.parse(updated.lastResponse.headers["date"] ?? "");
  invariant(!Number.isNaN(swappedAt), "Stripe sent no Date header");
  const resendAt = Math.floor(swappedAt / 1000) + 2;
  resends.push({ meter, subscription, item, resendAt });
  console.log(`Moved ${subscription.id} (${currency})`);
}

// Stripe takes a minute or two to aggregate the events reported just before
// the last swap.
console.log("\nWaiting 150s before sending usage again");
await sleep(150_000);

for (const resend of resends) {
  const value = await resendLastUsage(resend);
  console.log(
    `Usage of ${resend.subscription.id}: ${value === null ? "none this period" : `${value} sent again`}`,
  );
}

// The database pool would hold the process open otherwise.
process.exit(0);
