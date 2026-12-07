import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import type { AttributionTouch } from "@/attribution/touch";
import { User, UserSignupAttribution } from "@/database/models";
import type { SignupSource } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const AcquisitionQuery = `
  query Acquisition($days: Int!) {
    staffAcquisition(days: $days) {
      total { signups trials customers revenue }
      firstTouch { ...Channel }
      lastTouch { ...Channel }
      selfReported {
        source
        funnel { signups trials customers revenue }
      }
    }
  }

  fragment Channel on StaffAcquisitionChannel {
    channel
    funnel { signups trials customers revenue }
    campaigns { label funnel { signups } }
  }
`;

function daysFromNow(days: number) {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
}

async function createUser(input: {
  createdAt?: string;
  signupSource?: SignupSource;
  staff?: boolean;
}) {
  const userAccount = await factory.UserAccount.create();
  invariant(userAccount.userId, "A user account has no user");
  const user = await User.query().patchAndFetchById(userAccount.userId, {
    createdAt: input.createdAt ?? new Date().toISOString(),
    signupSource: input.signupSource ?? null,
    staff: input.staff ?? false,
  });
  return { user, account: userAccount };
}

async function attribute(
  userId: string,
  touches: {
    firstTouch: AttributionTouch | null;
    lastTouch: AttributionTouch | null;
  },
) {
  await UserSignupAttribution.query().insert({ userId, ...touches });
}

/** A Stripe subscription the user started on a team of their own. */
async function startSubscription(input: {
  subscriberId: string;
  stripeSubscriptionId: string;
  trial: boolean;
}) {
  const teamAccount = await factory.TeamAccount.create();
  await factory.Subscription.create({
    accountId: teamAccount.id,
    provider: "stripe",
    subscriberId: input.subscriberId,
    stripeSubscriptionId: input.stripeSubscriptionId,
    trialEndDate: input.trial ? daysFromNow(14) : null,
  });
}

const chatgptAd: AttributionTouch = {
  at: daysFromNow(-10),
  source: "chatgpt",
  medium: "cpc",
  campaign: "cmpn_1",
  clickIds: { oppref: "x" },
};

const googleSearch: AttributionTouch = {
  at: daysFromNow(-2),
  referrer: "www.google.com",
};

async function queryAcquisition(
  viewer: Awaited<ReturnType<typeof createUser>>,
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    viewer,
  );
  return request(app)
    .post("/graphql")
    .send({ query: AcquisitionQuery, variables: { days: 90 } });
}

describe("GraphQL staffAcquisition", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("refuses a viewer who is not staff", async () => {
    const viewer = await createUser({ createdAt: daysFromNow(-400) });

    const res = await queryAcquisition(viewer);

    expect(res.body.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
  });

  it("follows each signup of the window from its channel to what it paid", async () => {
    const viewer = await createUser({
      createdAt: daysFromNow(-400),
      staff: true,
    });

    const fromAd = await createUser({ signupSource: "ai_assistant" });
    await attribute(fromAd.user.id, {
      firstTouch: chatgptAd,
      lastTouch: googleSearch,
    });
    await startSubscription({
      subscriberId: fromAd.user.id,
      stripeSubscriptionId: "sub_ad",
      trial: true,
    });
    await Promise.all([
      factory.StripeInvoice.create({
        stripeSubscriptionId: "sub_ad",
        currency: "eur",
        total: 12_000,
        totalExcludingTax: 10_000,
      }),
      // Owed, not paid: worth nothing yet.
      factory.StripeInvoice.create({
        stripeSubscriptionId: "sub_ad",
        status: "open",
        currency: "eur",
        total: 50_000,
        totalExcludingTax: 50_000,
      }),
    ]);

    const direct = await createUser({});
    await attribute(direct.user.id, { firstTouch: null, lastTouch: null });
    await startSubscription({
      subscriberId: direct.user.id,
      stripeSubscriptionId: "sub_direct",
      trial: true,
    });

    await createUser({ signupSource: "word_of_mouth" });

    const outsideWindow = await createUser({ createdAt: daysFromNow(-120) });
    await attribute(outsideWindow.user.id, {
      firstTouch: chatgptAd,
      lastTouch: chatgptAd,
    });

    const res = await queryAcquisition(viewer);
    expectNoGraphQLError(res);
    const acquisition = res.body.data.staffAcquisition;

    expect(acquisition.total).toEqual({
      signups: 3,
      trials: 2,
      customers: 1,
      revenue: 100,
    });
    expect(acquisition.firstTouch).toEqual([
      {
        channel: "chatgpt_ads",
        funnel: { signups: 1, trials: 1, customers: 1, revenue: 100 },
        campaigns: [{ label: "chatgpt / cmpn_1", funnel: { signups: 1 } }],
      },
      {
        channel: "direct",
        funnel: { signups: 1, trials: 1, customers: 0, revenue: 0 },
        campaigns: [{ label: null, funnel: { signups: 1 } }],
      },
      {
        channel: "untracked",
        funnel: { signups: 1, trials: 0, customers: 0, revenue: 0 },
        campaigns: [{ label: null, funnel: { signups: 1 } }],
      },
    ]);
    expect(acquisition.selfReported).toEqual([
      {
        source: "ai_assistant",
        funnel: { signups: 1, trials: 1, customers: 1, revenue: 100 },
      },
      {
        source: "word_of_mouth",
        funnel: { signups: 1, trials: 0, customers: 0, revenue: 0 },
      },
      {
        source: null,
        funnel: { signups: 1, trials: 1, customers: 0, revenue: 0 },
      },
    ]);

    expect(acquisition.lastTouch[0]).toEqual({
      channel: "search",
      funnel: { signups: 1, trials: 1, customers: 1, revenue: 100 },
      campaigns: [{ label: "www.google.com", funnel: { signups: 1 } }],
    });
  });
});
