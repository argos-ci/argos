import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  Account,
  NotificationWorkflow,
  Subscription,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { stripe } from "@/stripe";
import {
  createTestMinuteItem,
  TRIAL_STRIPE_PRODUCT_ID,
  TRIAL_STRIPE_SUBSCRIPTION_ID,
} from "@/stripe/fixtures/trial-subscription";
import { getSentUsage, mockStripeBillingPeriod } from "@/stripe/testing";
import { setupRedis } from "@/util/redis/testing";

import { countTestMinutes } from "./testing";
import { applyTestMinutesUsage } from "./usage-update";

setupRedis();

describe("applyTestMinutesUsage", () => {
  const now = new Date();
  const currentPeriodEndDate = addDays(now, 20);

  beforeEach(async () => {
    await setupDatabase();
    vi.spyOn(notificationWorkflowJob, "push").mockResolvedValue();
    mockStripeBillingPeriod({
      start: addDays(now, -10),
      end: currentPeriodEndDate,
    });
    vi.spyOn(stripe.billing.meterEvents, "create").mockResolvedValue(
      {} as Stripe.Response<Stripe.Billing.MeterEvent>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A project of a team with 100 test minutes included and a $10 limit. */
  async function createProject(additionalTestMinutePrice: number | null) {
    const [account, plan, owner] = await Promise.all([
      factory.TeamAccount.create({ meteredSpendLimitByPeriod: 10 }),
      factory.Plan.create({
        usageBased: true,
        stripeProductId: TRIAL_STRIPE_PRODUCT_ID,
      }),
      factory.User.create(),
    ]);
    invariant(account.teamId, "A team account has a team");
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: owner.id,
      userLevel: "owner",
    });
    await factory.Subscription.create({
      accountId: account.id,
      planId: plan.id,
      subscriberId: owner.id,
      provider: "stripe",
      stripeSubscriptionId: TRIAL_STRIPE_SUBSCRIPTION_ID,
      startDate: addDays(now, -10).toISOString(),
      currentPeriodEndDate: currentPeriodEndDate.toISOString(),
      includedScreenshots: 1000,
      flatPrice: 100,
      additionalScreenshotPrice: 0.003,
      currency: "usd",
      includedTestMinutes: 100,
      additionalTestMinutePrice,
    });
    return factory.Project.create({ accountId: account.id });
  }

  /** What a run counting `minutes` ends with, some time ago. */
  async function runTests(
    project: Project,
    input: { minutes: number; minutesAgo: number },
  ) {
    const countedAt = new Date(now.getTime() - input.minutesAgo * 60_000);
    await countTestMinutes({
      projectId: project.id,
      minutes: input.minutes,
      countedAt,
    });
    await applyTestMinutesUsage(project.id);
    await Subscription.query()
      .where({ accountId: project.accountId })
      .whereNotNull("usageUpdatedAt")
      .patch({
        usageUpdatedAt: new Date(countedAt.getTime() + 1000).toISOString(),
      });
  }

  async function getThresholds() {
    const workflows = await NotificationWorkflow.query()
      .where({ type: "spend_limit" })
      .orderBy("id");
    return workflows.map(({ data }) => {
      invariant("threshold" in data, "An alert has a threshold");
      return data.threshold;
    });
  }

  test("alerts a charged team as its test minutes reach its spend limit", async () => {
    const project = await createProject(0.01);
    await runTests(project, { minutes: 590, minutesAgo: 3 });
    await expect(getThresholds()).resolves.toEqual([]);

    await runTests(project, { minutes: 20, minutesAgo: 2 });
    await expect(getThresholds()).resolves.toEqual([50]);

    await runTests(project, { minutes: 500, minutesAgo: 1 });
    await expect(getThresholds()).resolves.toEqual([50, 100]);
  });

  test("leaves Stripe out for a team that isn't charged", async () => {
    const project = await createProject(null);
    await runTests(project, { minutes: 5000, minutesAgo: 1 });
    await expect(getThresholds()).resolves.toEqual([]);
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });
});

describe("test minutes reported to Stripe", () => {
  // Billed on the 31st: the period runs from February 28 to March 31, while the
  // anniversary of its start is March 28.
  const periodStart = new Date("2026-02-28T12:00:00.000Z");
  const periodEnd = new Date("2026-03-31T12:00:00.000Z");
  const INCLUDED_TEST_MINUTES = 100;
  const TEST_MINUTE_PRICE = 0.0015;

  beforeEach(async () => {
    await setupDatabase();
    vi.spyOn(notificationWorkflowJob, "push").mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A project of a team whose Stripe subscription charges test minutes. */
  async function createProject() {
    mockStripeBillingPeriod({ start: periodStart, end: periodEnd }, [
      createTestMinuteItem(TEST_MINUTE_PRICE),
    ]);
    const [account, plan, subscriber] = await Promise.all([
      factory.TeamAccount.create(),
      factory.Plan.create({
        usageBased: true,
        stripeProductId: TRIAL_STRIPE_PRODUCT_ID,
        includedTestMinutes: INCLUDED_TEST_MINUTES,
      }),
      factory.User.create(),
    ]);
    await factory.Subscription.create({
      accountId: account.id,
      planId: plan.id,
      subscriberId: subscriber.id,
      provider: "stripe",
      stripeSubscriptionId: TRIAL_STRIPE_SUBSCRIPTION_ID,
      startDate: periodStart.toISOString(),
      // Unknown, so that the period and the price come from Stripe.
      currentPeriodEndDate: null,
      additionalTestMinutePrice: TEST_MINUTE_PRICE,
    });
    return factory.Project.create({ accountId: account.id });
  }

  /** Update the usage at `now`, and return what it sent to the meter. */
  async function reportUsage(project: Project, now: string) {
    const sent = await getSentUsage(now, () =>
      applyTestMinutesUsage(project.id),
    );
    return sent.get("test_minutes");
  }

  test.each([
    { usage: "below", used: INCLUDED_TEST_MINUTES - 1, value: "0" },
    { usage: "at", used: INCLUDED_TEST_MINUTES, value: "0" },
    { usage: "above", used: INCLUDED_TEST_MINUTES + 1, value: "1" },
  ])(
    "sends $value with usage $usage the included minutes",
    async ({ used, value }) => {
      const project = await createProject();
      await countTestMinutes({
        projectId: project.id,
        minutes: used,
        ranAt: new Date("2026-03-10T12:00:00.000Z"),
      });
      const now = "2026-03-11T12:00:00.000Z";
      await expect(reportUsage(project, now)).resolves.toEqual({
        value,
        sentAt: now,
      });
    },
  );

  test("counts the whole period until it closes, past the 28th", async () => {
    const project = await createProject();
    await countTestMinutes({
      projectId: project.id,
      minutes: INCLUDED_TEST_MINUTES + 50,
      ranAt: new Date("2026-03-10T12:00:00.000Z"),
    });

    const lastDay = "2026-03-30T12:00:00.000Z";
    await expect(reportUsage(project, lastDay)).resolves.toEqual({
      value: "50",
      sentAt: lastDay,
    });
    const nextPeriod = "2026-03-31T13:00:00.000Z";
    await expect(reportUsage(project, nextPeriod)).resolves.toEqual({
      value: "0",
      sentAt: nextPeriod,
    });
  });

  test("bills the minutes in the period they were counted over, when it closes in between", async () => {
    const project = await createProject();
    await countTestMinutes({
      projectId: project.id,
      minutes: INCLUDED_TEST_MINUTES + 50,
      ranAt: new Date("2026-03-10T12:00:00.000Z"),
    });
    const countScreenshots = Account.prototype.$getScreenshotCountBetween;
    vi.spyOn(
      Account.prototype,
      "$getScreenshotCountBetween",
    ).mockImplementation(async function (this: Account, ...args) {
      const count = await countScreenshots.apply(this, args);
      vi.setSystemTime(new Date("2026-03-31T12:00:05.000Z"));
      return count;
    });

    await expect(
      reportUsage(project, "2026-03-31T11:59:58.000Z"),
    ).resolves.toEqual({ value: "50", sentAt: "2026-03-31T11:59:59.000Z" });
  });
});
