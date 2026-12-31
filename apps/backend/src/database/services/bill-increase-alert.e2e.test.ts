import { invariant } from "@argos/util/invariant";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type Account,
  NotificationWorkflow,
  type Project,
  type StripeInvoice,
  type Subscription,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { notificationWorkflowJob } from "@/notification/workflow-job";

import { sendBillIncreaseAlert } from "./bill-increase-alert";

const STRIPE_CUSTOMER_ID = "cus_bill_increase";
const STRIPE_SUBSCRIPTION_ID = "sub_bill_increase";
const FLAT_PRICE = 100;
const INCLUDED_SCREENSHOTS = 10_000;
const ADDITIONAL_SCREENSHOT_PRICE = 0.01;

// Ten days into a period of 31, so the pace held so far is multiplied by 3.1.
const PERIOD_START = "2026-03-06T00:00:00.000Z";
const PERIOD_END = "2026-04-06T00:00:00.000Z";
const NOW = "2026-03-16T00:00:00.000Z";

/** A monthly usage-based team billed since September, with one owner. */
async function createTeam(input?: {
  interval?: "month" | "year";
  subscription?: Partial<Subscription>;
  account?: Partial<Account>;
}) {
  const plan = await factory.Plan.create({
    usageBased: true,
    interval: input?.interval ?? "month",
  });
  const account = await factory.TeamAccount.create({
    name: "Acme",
    slug: "acme",
    stripeCustomerId: STRIPE_CUSTOMER_ID,
    ...input?.account,
  });
  invariant(account.teamId, "a team account has a team");
  const owner = await factory.User.create();
  await factory.TeamUser.create({
    teamId: account.teamId,
    userId: owner.id,
    userLevel: "owner",
  });
  await factory.Subscription.create({
    accountId: account.id,
    planId: plan.id,
    flatPrice: FLAT_PRICE,
    includedScreenshots: INCLUDED_SCREENSHOTS,
    currency: "usd",
    additionalScreenshotPrice: ADDITIONAL_SCREENSHOT_PRICE,
    provider: "stripe",
    stripeSubscriptionId: STRIPE_SUBSCRIPTION_ID,
    subscriberId: owner.id,
    createdAt: "2025-09-06T00:00:00.000Z",
    startDate: PERIOD_START,
    currentPeriodEndDate: PERIOD_END,
    ...input?.subscription,
  });
  return { account, teamId: account.teamId, owner };
}

/** An invoice of the subscription, `amount` being before tax. */
async function createInvoice(
  stripeCreatedAt: string,
  amount: number,
  attributes?: Partial<StripeInvoice>,
) {
  await factory.StripeInvoice.create({
    stripeCustomerId: STRIPE_CUSTOMER_ID,
    stripeSubscriptionId: STRIPE_SUBSCRIPTION_ID,
    stripeCreatedAt,
    total: amount * 120,
    totalExcludingTax: amount * 100,
    ...attributes,
  });
}

/** Three past invoices of the same amount. */
async function createPastInvoices(amount = FLAT_PRICE) {
  await createInvoice("2026-01-06T00:00:00.000Z", amount);
  await createInvoice("2026-02-06T00:00:00.000Z", amount);
  await createInvoice("2026-03-06T00:00:00.000Z", amount);
}

async function uploadScreenshots(
  project: Project,
  buckets: [createdAt: string, screenshotCount: number][],
) {
  await factory.ScreenshotBucket.createMany(
    buckets.length,
    buckets.map(([createdAt, screenshotCount]) => ({
      projectId: project.id,
      createdAt,
      screenshotCount,
    })),
  );
}

async function createProject(
  account: Account,
  name: string,
  buckets: [createdAt: string, screenshotCount: number][] = [],
) {
  const project = await factory.Project.create({ accountId: account.id, name });
  await uploadScreenshots(project, buckets);
  return project;
}

/** Take `count` screenshots on the first day of the running period. */
async function takeScreenshots(account: Account, count: number) {
  return createProject(account, "web", [["2026-03-06T10:00:00.000Z", count]]);
}

async function getAlerts() {
  return NotificationWorkflow.query()
    .where({ type: "bill_increase" })
    .withGraphFetched("recipients")
    .orderBy("id");
}

beforeEach(async () => {
  await setupDatabase();
  vi.spyOn(notificationWorkflowJob, "push").mockReset().mockResolvedValue();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sendBillIncreaseAlert", () => {
  it("tells the members managing the billing where the bill is heading and why", async () => {
    const { account, teamId, owner } = await createTeam();
    const [billingUser, member] = await Promise.all([
      factory.User.create(),
      factory.User.create(),
    ]);
    await factory.TeamUser.createMany(2, [
      { teamId, userId: billingUser.id, userLevel: "billing" },
      { teamId, userId: member.id, userLevel: "member" },
    ]);
    await createPastInvoices();
    // Neither a full cycle nor one of the last three.
    await createInvoice("2026-03-08T00:00:00.000Z", 900, {
      billingReason: "subscription_update",
    });
    await createInvoice("2025-12-06T00:00:00.000Z", 900);

    await createProject(account, "web", [
      ["2026-02-10T00:00:00.000Z", 2_000],
      // Further into the last period than this one has run.
      ["2026-02-25T00:00:00.000Z", 5_000],
      ["2026-03-10T00:00:00.000Z", 17_000],
    ]);
    await createProject(account, "docs", [
      ["2026-02-10T00:00:00.000Z", 3_000],
      ["2026-03-10T00:00:00.000Z", 1_000],
    ]);
    const mobile = await createProject(account, "mobile");
    const media = await factory.Media.create({ projectId: mobile.id });
    await factory.MediaVersion.create({
      mediaId: media.id,
      uploadedAt: "2026-03-12T00:00:00.000Z",
      billedUnits: 2_000,
    });

    await sendBillIncreaseAlert(account.id);

    const alerts = await getAlerts();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.data).toEqual({
      accountName: "Acme",
      accountSlug: "acme",
      currency: "usd",
      // 20,000 screenshots, 10,000 of them beyond the plan.
      currentAmount: 200,
      // 62,000 at this pace, 52,000 of them beyond the plan.
      projectedAmount: 620,
      averageAmount: 100,
      invoicesCount: 3,
      periodEndDate: PERIOD_END,
      projects: [
        { name: "web", current: 17_000, previous: 2_000 },
        { name: "mobile", current: 2_000, previous: 0 },
      ],
      spendLimit: null,
      pausesBuilds: false,
    });
    expect(
      alerts[0]?.recipients?.map((recipient) => recipient.userId).sort(),
    ).toEqual([owner.id, billingUser.id].sort());
    expect(notificationWorkflowJob.push).toHaveBeenCalledExactlyOnceWith(
      alerts[0]?.id,
    );
  });

  it("alerts once per billing period", async () => {
    const { account } = await createTeam();
    await createPastInvoices();
    const project = await takeScreenshots(account, 20_000);

    await Promise.all([
      sendBillIncreaseAlert(account.id),
      sendBillIncreaseAlert(account.id),
    ]);
    vi.setSystemTime(new Date("2026-03-20T00:00:00.000Z"));
    await sendBillIncreaseAlert(account.id);
    expect(await getAlerts()).toHaveLength(1);

    await uploadScreenshots(project, [["2026-04-10T00:00:00.000Z", 20_000]]);
    vi.setSystemTime(new Date("2026-04-16T00:00:00.000Z"));
    await sendBillIncreaseAlert(account.id);
    expect(await getAlerts()).toHaveLength(2);
  });

  it("reads the projection of a team whose builds pause at its spend limit up to that limit", async () => {
    // $220 at the limit, under the $250 an alert takes.
    const { account } = await createTeam({
      account: {
        meteredSpendLimitByPeriod: 120,
        blockWhenSpendLimitIsReached: true,
      },
    });
    await createPastInvoices();
    await takeScreenshots(account, 20_000);

    await sendBillIncreaseAlert(account.id);
    expect(await getAlerts()).toHaveLength(0);

    await account.$query().patch({ blockWhenSpendLimitIsReached: false });
    await sendBillIncreaseAlert(account.id);
    const alerts = await getAlerts();
    expect(alerts.map((alert) => alert.data)).toEqual([
      expect.objectContaining({
        projectedAmount: 620,
        spendLimit: 120,
        pausesBuilds: false,
      }),
    ]);
  });

  it.each<{
    name: string;
    team?: Parameters<typeof createTeam>[0];
    pastAmount?: number;
    screenshots: number;
    now?: string;
  }>([
    {
      // $140 so far, heading for $434.
      name: "a period that has not cost 1.5 times the past invoices yet",
      screenshots: 14_000,
    },
    {
      // $525 so far, heading for $651.
      name: "a bill heading for less than twice the past invoices",
      pastAmount: 350,
      screenshots: 52_500,
      now: "2026-03-31T00:00:00.000Z",
    },
    {
      // $120 so far, heading for $168.
      name: "a bill that doubled but stays under $250",
      team: { subscription: { flatPrice: 20 } },
      pastAmount: 20,
      screenshots: 20_000,
      now: "2026-03-31T00:00:00.000Z",
    },
    {
      // $400 so far, heading for $455, $55 of it for screenshots.
      name: "a bill that grew because the team moved to a bigger plan",
      team: { subscription: { flatPrice: 400 } },
      screenshots: 5_000,
    },
    {
      name: "the first day of a period",
      screenshots: 100_000,
      now: "2026-03-06T23:00:00.000Z",
    },
    {
      name: "a yearly plan",
      team: { interval: "year" },
      screenshots: 100_000,
    },
    {
      name: "a team never billed yet",
      pastAmount: 0,
      screenshots: 100_000,
    },
  ])("leaves out $name", async ({ team, pastAmount, screenshots, now }) => {
    const { account } = await createTeam(team);
    await createPastInvoices(pastAmount);
    await takeScreenshots(account, screenshots);
    vi.setSystemTime(new Date(now ?? NOW));

    await sendBillIncreaseAlert(account.id);

    expect(await getAlerts()).toHaveLength(0);
  });
});
