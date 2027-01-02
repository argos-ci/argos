#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { invariant } from "@argos/util/invariant";
import Stripe from "stripe";
import { z } from "zod";

import { RUNNING_SUBSCRIPTION_STATUSES, Subscription } from "@/database/models";
import { getIncludedTestMinutes } from "@/database/services/period-usage";

import {
  getPlanItemFromStripeSubscription,
  getSingleItemFromStripeSubscription,
  stripe,
  TEST_MINUTES_METER,
  type UsagePriceType,
} from "..";

/**
 * Starts billing test minutes through Stripe (ARG-608), in three steps:
 *
 * 1. `--create` makes the meter, the product and its prices. The product's id
 *    goes in `TEST_MINUTE_STRIPE_PRODUCT_ID`, and the code that knows these
 *    prices is deployed before step 3: an older one takes them for a second plan
 *    price, and stops syncing the subscription.
 * 2. `--export <file>`, with `ARGOS_TARGET=prod-ro` and no Stripe key, writes
 *    what Argos knows of every Stripe subscription. One process may hold a
 *    Stripe key or a production database, never both (`assertSafeDataTarget`).
 * 3. `--argos <file>`, with the Stripe key and no production database, adds the
 *    price to the subscriptions that lack it, and compares the usage Argos
 *    counted with the one Stripe got for those that have it.
 *
 * Steps 1 and 3 only print what they would do, unless passed `--apply`. Running
 * them again does what is left.
 */
const { values } = parseArgs({
  options: {
    create: { type: "boolean", default: false },
    export: { type: "string" },
    argos: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});

const PRICE_TYPE = "test_minute" satisfies UsagePriceType;

/** $1.50, or €1.50, per 1,000. In cents. */
const UNIT_AMOUNT_DECIMAL = "0.15";

// Stripe refuses a subscription with two intervals, and some are yearly.
const PRICES = (["usd", "eur"] as const).flatMap((currency) =>
  (["month", "year"] as const).map((interval) => ({
    currency,
    interval,
    key: getLookupKey(currency, interval),
  })),
);

const ArgosSubscriptionsSchema = z.record(
  z.string(),
  z.object({
    account: z.string(),
    plan: z.string(),
    /** Whether the plan includes test minutes, and bills the next ones. */
    billable: z.boolean(),
    /** Null until Argos has the price, which the webhook saves. */
    additionalTestMinutes: z.number().nullable(),
  }),
);

function getLookupKey(currency: string, interval: string) {
  return `${PRICE_TYPE}_${currency}_${interval}`;
}

async function listTestMinutePrices(): Promise<Map<string, Stripe.Price>> {
  const { data } = await stripe.prices.list({
    lookup_keys: PRICES.map(({ key }) => key),
    active: true,
  });
  return new Map(
    data.map((price) => {
      invariant(price.lookup_key, "A price found by lookup key has none");
      return [price.lookup_key, price];
    }),
  );
}

async function findMeter() {
  for await (const meter of stripe.billing.meters.list({ status: "active" })) {
    if (meter.event_name === TEST_MINUTES_METER) {
      // Argos sends the running total of the period after every run.
      invariant(
        meter.default_aggregation.formula === "last",
        `Meter ${meter.id} does not keep the last value`,
      );
      return meter;
    }
  }
  return null;
}

async function findProduct() {
  for await (const product of stripe.products.list({ active: true })) {
    if (product.metadata["type"] === PRICE_TYPE) {
      return product;
    }
  }
  return null;
}

async function create() {
  const existing = {
    meter: await findMeter(),
    product: await findProduct(),
    prices: await listTestMinutePrices(),
  };
  console.log("Meter:", existing.meter?.id ?? "to create");
  console.log("Product:", existing.product?.id ?? "to create");
  for (const { key } of PRICES) {
    console.log(`${key}:`, existing.prices.get(key)?.id ?? "to create");
  }
  if (!values.apply) {
    return;
  }

  const meter =
    existing.meter ??
    (await stripe.billing.meters.create({
      display_name: "Test minutes",
      event_name: TEST_MINUTES_METER,
      default_aggregation: { formula: "last" },
      customer_mapping: {
        event_payload_key: "stripe_customer_id",
        type: "by_id",
      },
      value_settings: { event_payload_key: "value" },
    }));
  const product =
    existing.product ??
    (await stripe.products.create({
      name: "Additional test minute",
      // The one of additional screenshots.
      tax_code: "txcd_10103001",
      metadata: { type: PRICE_TYPE },
    }));
  for (const { currency, interval, key } of PRICES) {
    if (existing.prices.has(key)) {
      continue;
    }
    await stripe.prices.create({
      product: product.id,
      currency,
      unit_amount_decimal: Stripe.Decimal.from(UNIT_AMOUNT_DECIMAL),
      recurring: { interval, usage_type: "metered", meter: meter.id },
      tax_behavior: "exclusive",
      metadata: { type: PRICE_TYPE },
      lookup_key: key,
    });
  }
  const prices = await listTestMinutePrices();
  const defaultPrice = prices.get(getLookupKey("usd", "month"));
  invariant(defaultPrice, "The monthly USD price was not created");
  // What a checkout subscribes a team to (`getDefaultTeamPlanItems`).
  await stripe.products.update(product.id, { default_price: defaultPrice.id });
  console.log(
    `\nMeter ${meter.id}, product ${product.id}, prices ${[...prices.values()].map(({ id }) => id).join(", ")}`,
  );
}

async function exportArgosSubscriptions(path: string) {
  const subscriptions = await Subscription.query()
    .where("provider", "stripe")
    .whereNotNull("stripeSubscriptionId")
    .withGraphFetched("[plan, account]");
  const exported: z.infer<typeof ArgosSubscriptionsSchema> = {};
  for (const subscription of subscriptions) {
    const { stripeSubscriptionId, plan, account } = subscription;
    invariant(stripeSubscriptionId, "A Stripe subscription has no Stripe id");
    const isCharged = subscription.additionalTestMinutePrice !== null;
    const manager = account.$getSubscriptionManager();
    exported[stripeSubscriptionId] = {
      account: account.slug,
      plan: plan.name,
      billable:
        plan.usageBased && getIncludedTestMinutes(subscription, plan) !== null,
      additionalTestMinutes: isCharged
        ? (await manager.getAdditionalTestMinutes()).count
        : null,
    };
  }
  writeFileSync(path, JSON.stringify(exported, null, 2));
  console.log(`${subscriptions.length} subscriptions written to ${path}`);
}

async function getStripeTestMinutes(
  subscription: Stripe.Subscription,
  item: Stripe.SubscriptionItem,
) {
  invariant(
    typeof subscription.customer === "string",
    "A listed subscription came with its customer expanded",
  );
  invariant(item.price.recurring?.meter, `${item.price.id} has no meter`);
  // Stripe wants whole minutes.
  const toMinute = (timestamp: number) => Math.floor(timestamp / 60) * 60;
  const { data } = await stripe.billing.meters.listEventSummaries(
    item.price.recurring.meter,
    {
      customer: subscription.customer,
      start_time: toMinute(item.current_period_start),
      end_time: toMinute(Date.now() / 1000) + 60,
    },
  );
  return data[0]?.aggregated_value ?? 0;
}

async function addPrice(path: string) {
  const argos = ArgosSubscriptionsSchema.parse(
    JSON.parse(readFileSync(path, "utf8")),
  );
  const prices = await listTestMinutePrices();

  type Row = Record<"subscription" | "status", string> & {
    account: string | undefined;
    plan: string | undefined;
  };
  const charged: (Row & { counted: number | null; sent: number })[] = [];
  const skipped: (Row & { reason: string })[] = [];
  const additions: (Row & { key: string; price: string })[] = [];
  for (const status of RUNNING_SUBSCRIPTION_STATUSES) {
    for await (const subscription of stripe.subscriptions.list({
      status,
      limit: 100,
    })) {
      const known = argos[subscription.id];
      const row: Row = {
        subscription: subscription.id,
        account: known?.account,
        plan: known?.plan,
        status,
      };
      if (!known) {
        skipped.push({ ...row, reason: "unknown to Argos" });
        continue;
      }
      const item = getSingleItemFromStripeSubscription(
        subscription,
        PRICE_TYPE,
      );
      if (item) {
        charged.push({
          ...row,
          counted: known.additionalTestMinutes,
          sent: await getStripeTestMinutes(subscription, item),
        });
        continue;
      }
      if (!known.billable) {
        skipped.push({ ...row, reason: "plan without paid test minutes" });
        continue;
      }
      // A schedule sets the items again at its next phase, without the price.
      if (subscription.schedule) {
        skipped.push({ ...row, reason: "on a schedule, add it by hand" });
        continue;
      }
      const { recurring, currency } =
        getPlanItemFromStripeSubscription(subscription).price;
      invariant(recurring, `${subscription.id} has a plan billed once`);
      const key = getLookupKey(currency, recurring.interval);
      const price = prices.get(key);
      if (!price || recurring.interval_count !== 1) {
        skipped.push({ ...row, reason: `no price for its plan (${key})` });
        continue;
      }
      additions.push({ ...row, key, price: price.id });
    }
  }

  console.log(
    `\nWith the price, test minutes this period (${charged.length}):`,
  );
  console.table(
    charged.map((row) => ({ ...row, same: row.counted === row.sent })),
  );
  console.log(`\nSkipped (${skipped.length}):`);
  console.table(skipped);
  console.log(`\nTo add (${additions.length}):`);
  console.table(additions);
  if (!values.apply) {
    return;
  }

  // Argos sends the total of the period after the next run, so what was counted
  // before the price is billed too. The webhook saves the price on Argos.
  for (const { subscription, price } of additions) {
    await stripe.subscriptions.update(subscription, {
      items: [{ price }],
      proration_behavior: "none",
    });
    console.log(`Added to ${subscription}`);
  }
}

if (values.create) {
  await create();
} else if (values.export) {
  await exportArgosSubscriptions(values.export);
} else {
  invariant(values.argos, "Pass --create, --export <file> or --argos <file>");
  await addPrice(values.argos);
}
if (!values.export && !values.apply) {
  console.log("\nNothing was changed on Stripe. Pass --apply to do it.");
}

// The database pool would hold the process open otherwise.
process.exit(0);
