import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Build, Project, ScreenshotBucket } from "@/database/models";
import { BuildNotification, ScreenshotDiff } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { stripe } from "@/stripe";
import {
  ENDED_TRIAL_STRIPE_SUBSCRIPTION,
  TRIAL_INCLUDED_SCREENSHOTS,
  TRIAL_STRIPE_PRODUCT_ID,
  TRIAL_STRIPE_SUBSCRIPTION_ID,
} from "@/stripe/fixtures/trial-subscription";

import { job, performBuild } from ".";

describe("build", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  describe("performBuild", () => {
    let build: Build;
    let project: Project;
    let compareBucket: ScreenshotBucket;

    beforeEach(async () => {
      project = await factory.Project.create({
        githubRepositoryId: null,
      });
      compareBucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
      });
      build = await factory.Build.create({
        baseScreenshotBucketId: null,
        compareScreenshotBucketId: compareBucket.id,
        projectId: project.id,
        jobStatus: "progress",
        conclusion: null,
      });
      const file = await factory.File.create({
        type: "screenshot",
      });
      await factory.Screenshot.create({
        name: "b",
        screenshotBucketId: compareBucket.id,
        fileId: file.id,
      });
      await factory.ScreenshotBucket.create({
        projectId: project.id,
        complete: true,
      });
    });

    it("works", async () => {
      await performBuild(build);
      const notifications = await BuildNotification.query()
        .where("buildId", build.id)
        .orderBy("createdAt", "asc");

      expect(notifications).toHaveLength(2);
      expect(notifications[0]).toHaveProperty("type", "progress");
      expect(notifications[1]).toHaveProperty("type", "diff-detected");

      const diffs = await ScreenshotDiff.query().where("buildId", build.id);
      expect(diffs).toHaveLength(1);
      expect(diffs[0]).toHaveProperty("jobStatus", "complete");
      expect(diffs[0]).toHaveProperty("score", null);
      expect(diffs[0]).toHaveProperty("s3Id", null);
    });
  });

  describe("usage reported to Stripe", () => {
    // Billed on the 31st: the period runs from February 28 to March 31, while
    // the anniversary of its start is March 28.
    const periodStart = new Date("2026-02-28T12:00:00.000Z");
    const periodEnd = new Date("2026-03-31T12:00:00.000Z");
    let project: Project;

    beforeEach(async () => {
      vi.restoreAllMocks();
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue({
        ...ENDED_TRIAL_STRIPE_SUBSCRIPTION,
        trial_end: null,
        items: {
          data: ENDED_TRIAL_STRIPE_SUBSCRIPTION.items.data.map((item) => ({
            ...item,
            current_period_start: periodStart.getTime() / 1000,
            current_period_end: periodEnd.getTime() / 1000,
          })),
        },
      } as Stripe.Response<Stripe.Subscription>);

      const [account, plan, subscriber] = await Promise.all([
        factory.TeamAccount.create(),
        factory.Plan.create({
          usageBased: true,
          stripeProductId: TRIAL_STRIPE_PRODUCT_ID,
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
      });
      project = await factory.Project.create({
        accountId: account.id,
        githubRepositoryId: null,
      });
      await factory.ScreenshotBucket.create({
        projectId: project.id,
        screenshotCount: TRIAL_INCLUDED_SCREENSHOTS + 5000,
        createdAt: new Date("2026-03-10T12:00:00.000Z").toISOString(),
      });
    });

    /** Run a build at `now`, and return the overage sent to Stripe's meter. */
    async function reportUsage(now: Date) {
      const bucket = await factory.ScreenshotBucket.create({
        projectId: project.id,
      });
      const build = await factory.Build.create({
        baseScreenshotBucketId: null,
        compareScreenshotBucketId: bucket.id,
        projectId: project.id,
        jobStatus: "progress",
        conclusion: null,
      });
      const send = vi
        .spyOn(stripe.billing.meterEvents, "create")
        .mockReset()
        .mockResolvedValue({} as Stripe.Response<Stripe.Billing.MeterEvent>);
      vi.useFakeTimers({ toFake: ["Date"], now });
      try {
        await performBuild(build);
      } finally {
        vi.useRealTimers();
      }
      const events = send.mock.calls.map(([event]) => event);
      return events.find((event) => event.event_name === "screenshots")
        ?.payload["value"];
    }

    it("counts the whole period until Stripe closes it", async () => {
      // The end of the period is not known yet: the build syncs it first.
      await expect(
        reportUsage(new Date("2026-03-30T12:00:00.000Z")),
      ).resolves.toBe("5000");
      // Closed, though the renewal is not synced yet.
      await expect(
        reportUsage(new Date("2026-03-31T13:00:00.000Z")),
      ).resolves.toBe("0");
    });
  });

  describe("requeueStalled", () => {
    const now = new Date("2026-11-22T12:00:00.000Z");
    const minutesAgo = (minutes: number) =>
      new Date(now.getTime() - minutes * 60 * 1000).toISOString();

    function createPendingBuild(finalizedAt: string | null) {
      return factory.Build.create({
        jobStatus: "pending",
        conclusion: null,
        stats: null,
        createdAt: minutesAgo(3 * 24 * 60),
        finalizedAt,
      });
    }

    it("queues again the finalized builds no job picked up", async () => {
      const [stalled] = await Promise.all([
        createPendingBuild(minutesAgo(15)),
        // Still on its way through the queue.
        createPendingBuild(minutesAgo(2)),
        // Still uploading.
        createPendingBuild(null),
        // Left alone past a day.
        createPendingBuild(minutesAgo(2 * 24 * 60)),
        factory.Build.create({
          jobStatus: "progress",
          conclusion: null,
          stats: null,
          finalizedAt: minutesAgo(15),
        }),
      ]);
      const push = vi.spyOn(job, "push").mockResolvedValue();

      await job.requeueStalled(now);

      expect(push).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith(stalled.id);
    });
  });
});
