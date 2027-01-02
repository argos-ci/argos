import { invariant } from "@argos/util/invariant";
import type Stripe from "stripe";
import { vi } from "vitest";

import { stripe } from ".";
import { ENDED_TRIAL_STRIPE_SUBSCRIPTION } from "./fixtures/trial-subscription";

/**
 * Make Stripe state this billing period for the subscription of
 * `fixtures/trial-subscription.ts`, and these items on top of its plan.
 */
export function mockStripeBillingPeriod(
  period: { start: Date; end: Date },
  items: object[] = [],
): void {
  vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue({
    ...ENDED_TRIAL_STRIPE_SUBSCRIPTION,
    trial_end: null,
    items: {
      data: [...ENDED_TRIAL_STRIPE_SUBSCRIPTION.items.data, ...items].map(
        (item) => ({
          ...item,
          current_period_start: period.start.getTime() / 1000,
          current_period_end: period.end.getTime() / 1000,
        }),
      ),
    },
  } as Stripe.Response<Stripe.Subscription>);
}

/** What `report` sends at `now` to each Stripe meter, by the meter's name. */
export async function getSentUsage(
  now: string,
  report: () => Promise<unknown>,
): Promise<Map<string, { value: string | undefined; sentAt: string }>> {
  const send = vi
    .spyOn(stripe.billing.meterEvents, "create")
    .mockReset()
    .mockResolvedValue({} as Stripe.Response<Stripe.Billing.MeterEvent>);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  try {
    await report();
  } finally {
    vi.useRealTimers();
  }
  return new Map(
    send.mock.calls.map(([event]) => {
      invariant(event.timestamp, "Usage was sent to Stripe without a date");
      return [
        event.event_name,
        {
          value: event.payload["value"],
          sentAt: new Date(event.timestamp * 1000).toISOString(),
        },
      ];
    }),
  );
}
