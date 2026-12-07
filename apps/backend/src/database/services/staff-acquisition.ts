import {
  ACQUISITION_CHANNELS,
  getAcquisitionDetail,
  getSignupChannel,
  type AcquisitionChannel,
} from "@/attribution/channel";
import type { AttributionTouch } from "@/attribution/touch";
import { getInvoiceRevenue, toEuros } from "@/stripe/revenue";

import {
  StripeInvoice,
  Subscription,
  User,
  type SignupSource,
} from "../models";

type AcquisitionFunnel = {
  signups: number;
  /** Signups who started a trial, on any team. */
  trials: number;
  /** Signups who started a subscription that paid at least one invoice. */
  customers: number;
  /** What the subscriptions they started were paid, in euros, tax excluded. */
  revenue: number;
};

type AcquisitionChannelGroup = {
  channel: AcquisitionChannel;
  funnel: AcquisitionFunnel;
  campaigns: { label: string | null; funnel: AcquisitionFunnel }[];
};

export type StaffAcquisition = {
  total: AcquisitionFunnel;
  firstTouch: AcquisitionChannelGroup[];
  lastTouch: AcquisitionChannelGroup[];
  selfReported: { source: SignupSource | null; funnel: AcquisitionFunnel }[];
};

type TouchKind = "first" | "last";

type SignupRow = Record<
  TouchKind,
  { channel: AcquisitionChannel; label: string | null }
> & {
  source: SignupSource | null;
  trial: boolean;
  revenue: number;
};

/** The users who signed up within the last `days` days, bots left out. */
function querySignups(days: number) {
  return User.query()
    .where("users.type", "user")
    .whereRaw(`users."createdAt" >= now() - make_interval(days => ?)`, [days]);
}

/**
 * What the subscriptions each signup started came to: whether one was a
 * trial, and what they were paid. A subscription is credited to its
 * subscriber, the user who started it, whichever team it bills.
 */
async function getSignupOutcomes(days: number) {
  const subscriptions = await Subscription.query()
    .select("subscriberId", "trialEndDate", "stripeSubscriptionId")
    .whereIn("subscriberId", querySignups(days).select("users.id"));
  const invoices = await StripeInvoice.query()
    .select(
      "stripeSubscriptionId",
      "currency",
      "total",
      "totalExcludingTax",
      "totalTaxesAmount",
      "creditedAmountExcludingTax",
    )
    .where("status", "paid")
    .whereIn(
      "stripeSubscriptionId",
      subscriptions.flatMap((subscription) =>
        subscription.stripeSubscriptionId
          ? [subscription.stripeSubscriptionId]
          : [],
      ),
    );

  const invoicesBySubscriptionId = Map.groupBy(
    invoices,
    (invoice) => invoice.stripeSubscriptionId,
  );
  const getRevenue = (subscription: Subscription) =>
    (invoicesBySubscriptionId.get(subscription.stripeSubscriptionId) ?? [])
      .map((invoice) => toEuros(getInvoiceRevenue(invoice)))
      .reduce((total, amount) => total + amount, 0);

  return new Map(
    Array.from(
      Map.groupBy(subscriptions, (subscription) => subscription.subscriberId),
      ([subscriberId, started]) => [
        subscriberId,
        {
          trial: started.some((subscription) => subscription.trialEndDate),
          revenue: started
            .map(getRevenue)
            .reduce((total, amount) => total + amount, 0),
        },
      ],
    ),
  );
}

function getFunnel(rows: SignupRow[]): AcquisitionFunnel {
  const customers = rows.filter((row) => row.revenue > 0);
  return {
    signups: rows.length,
    trials: rows.filter((row) => row.trial).length,
    customers: customers.length,
    revenue: customers.reduce((total, row) => total + row.revenue, 0),
  };
}

function getChannelGroups(
  rows: SignupRow[],
  kind: TouchKind,
): AcquisitionChannelGroup[] {
  const rowsByChannel = Map.groupBy(rows, (row) => row[kind].channel);
  return ACQUISITION_CHANNELS.flatMap((channel) => {
    const channelRows = rowsByChannel.get(channel);
    if (!channelRows) {
      return [];
    }
    return [
      {
        channel,
        funnel: getFunnel(channelRows),
        campaigns: Array.from(
          Map.groupBy(channelRows, (row) => row[kind].label),
          ([label, campaignRows]) => ({
            label,
            funnel: getFunnel(campaignRows),
          }),
        ),
      },
    ];
  });
}

/**
 * The signups of the last `days` days by the channel their first and last
 * touches came through, and by what they answered on the welcome page, each
 * with how many went on to try and pay for Argos.
 */
export async function getStaffAcquisition(
  days: number,
): Promise<StaffAcquisition> {
  const [signups, outcomes] = await Promise.all([
    querySignups(days)
      .leftJoin(
        "user_signup_attributions as attribution",
        "attribution.userId",
        "users.id",
      )
      .select(
        "users.id",
        "users.signupSource",
        "attribution.id as attributionId",
        "attribution.firstTouch",
        "attribution.lastTouch",
      )
      .castTo<
        {
          id: string;
          signupSource: SignupSource | null;
          attributionId: string | null;
          firstTouch: AttributionTouch | null;
          lastTouch: AttributionTouch | null;
        }[]
      >(),
    getSignupOutcomes(days),
  ]);

  const rows = signups.map((signup): SignupRow => {
    const tracked = signup.attributionId !== null;
    const outcome = outcomes.get(signup.id);
    return {
      first: {
        channel: getSignupChannel({ tracked, touch: signup.firstTouch }),
        label: signup.firstTouch
          ? getAcquisitionDetail(signup.firstTouch)
          : null,
      },
      last: {
        channel: getSignupChannel({ tracked, touch: signup.lastTouch }),
        label: signup.lastTouch ? getAcquisitionDetail(signup.lastTouch) : null,
      },
      source: signup.signupSource,
      trial: outcome?.trial ?? false,
      revenue: outcome?.revenue ?? 0,
    };
  });
  const rowsBySource = Map.groupBy(rows, (row) => row.source);

  return {
    total: getFunnel(rows),
    firstTouch: getChannelGroups(rows, "first"),
    lastTouch: getChannelGroups(rows, "last"),
    selfReported: [...User.signupSources, null].flatMap((source) => {
      const sourceRows = rowsBySource.get(source);
      return sourceRows ? [{ source, funnel: getFunnel(sourceRows) }] : [];
    }),
  };
}
