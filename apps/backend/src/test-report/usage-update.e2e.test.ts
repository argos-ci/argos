import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  NotificationWorkflow,
  Subscription,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { stripe } from "@/stripe";
import {
  ENDED_TRIAL_STRIPE_SUBSCRIPTION,
  TRIAL_STRIPE_PRODUCT_ID,
  TRIAL_STRIPE_SUBSCRIPTION_ID,
} from "@/stripe/fixtures/trial-subscription";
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
    vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue({
      ...ENDED_TRIAL_STRIPE_SUBSCRIPTION,
      trial_end: null,
      items: {
        data: ENDED_TRIAL_STRIPE_SUBSCRIPTION.items.data.map((item) => ({
          ...item,
          current_period_end: currentPeriodEndDate.getTime() / 1000,
        })),
      },
    } as Stripe.Response<Stripe.Subscription>);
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
