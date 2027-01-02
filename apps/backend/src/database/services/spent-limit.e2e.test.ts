import { beforeEach, describe, expect, it } from "vitest";

import type { Account, Plan, Project, Subscription } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { countTestMinutes } from "@/test-report/testing";

import {
  checkIsBlockedBySpendLimit,
  getSpendLimitThreshold,
} from "./spend-limit";

describe("spent limit", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  const now = new Date();
  let account: Account;
  let plan: Plan;
  let project: Project;
  let subscription: Subscription;

  beforeEach(async () => {
    plan = await factory.Plan.create({
      usageBased: true,
    });
    account = await factory.TeamAccount.create({
      meteredSpendLimitByPeriod: 500,
      blockWhenSpendLimitIsReached: true,
    });
    const user = await factory.User.create();
    subscription = await factory.Subscription.create({
      accountId: account.id,
      planId: plan.id,
      includedScreenshots: 1000,
      currency: "usd",
      additionalScreenshotPrice: 0.5,
      additionalStorybookScreenshotPrice: 0.25,
      provider: "stripe",
      stripeSubscriptionId: "sub_123",
      subscriberId: user.id,
      startDate: new Date("2021-01-01").toISOString(),
      usageUpdatedAt: new Date(now.getTime() - 4000).toISOString(),
    });
    project = await factory.Project.create({
      accountId: account.id,
    });
    await factory.ScreenshotBucket.createMany(2, [
      {
        createdAt: new Date(now.getTime() - 5000).toISOString(),
        projectId: project.id,
        complete: true,
        screenshotCount: 1000,
      },
      {
        createdAt: new Date(now.getTime() - 3000).toISOString(),
        projectId: project.id,
        complete: true,
        screenshotCount: 502,
      },
    ]);
  });

  describe("getSpendLimitThreshold", () => {
    describe("checkIsBlockedBySpendLimit", () => {
      describe("with limit reached", () => {
        beforeEach(async () => {
          await factory.ScreenshotBucket.createMany(2, [
            {
              createdAt: new Date(now.getTime() - 3000).toISOString(),
              projectId: project.id,
              complete: true,
              screenshotCount: 10000,
            },
          ]);
        });

        describe("without spend limit", () => {
          beforeEach(async () => {
            await account.$query().patchAndFetch({
              meteredSpendLimitByPeriod: null,
            });
          });

          it("returns false", async () => {
            const isOverLimit = await checkIsBlockedBySpendLimit(account);
            expect(isOverLimit).toBe(false);
          });
        });

        describe("without a usage based plan", () => {
          beforeEach(async () => {
            await plan.$query().patchAndFetch({
              usageBased: false,
            });
          });

          it("returns false", async () => {
            const isOverLimit = await checkIsBlockedBySpendLimit(account);
            expect(isOverLimit).toBe(false);
          });
        });

        describe("on a forced usage-based plan", () => {
          beforeEach(async () => {
            await account.$query().patchAndFetch({ forcedPlanId: plan.id });
          });

          it("returns false, with no subscription to charge", async () => {
            const isOverLimit = await checkIsBlockedBySpendLimit(account);
            expect(isOverLimit).toBe(false);
          });
        });

        describe("without `blockWhenSpendLimitIsReached` set to false", () => {
          beforeEach(async () => {
            await account.$query().patchAndFetch({
              blockWhenSpendLimitIsReached: false,
            });
          });

          it("returns false", async () => {
            const isOverLimit = await checkIsBlockedBySpendLimit(account);
            expect(isOverLimit).toBe(false);
          });
        });

        it("returns true", async () => {
          const isOverLimit = await checkIsBlockedBySpendLimit(account);
          expect(isOverLimit).toBe(true);
        });
      });

      describe("with screenshots held by a build not finalized", () => {
        beforeEach(async () => {
          await factory.ScreenshotBucket.create({
            projectId: project.id,
            complete: false,
            uploadedScreenshotCount: 600,
            lastUploadAt: now.toISOString(),
          });
        });

        it("counts them without billing them", async () => {
          expect(await checkIsBlockedBySpendLimit(account)).toBe(true);
          expect(
            await account
              .$getSubscriptionManager()
              .getAdditionalScreenshotCost(),
          ).toBe(251);
        });
      });
    });

    describe("without spend limit", () => {
      beforeEach(async () => {
        await account.$query().patchAndFetch({
          meteredSpendLimitByPeriod: null,
        });
      });

      it("returns null", async () => {
        const threshold = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: true,
        });
        expect(threshold).toBeNull();
      });
    });

    describe("with spend limit", () => {
      it("returns the correct threshold", async () => {
        const threshold = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: true,
        });
        expect(threshold).toBe(50);
      });
    });

    describe("with `usageUpdatedAt` null", () => {
      beforeEach(async () => {
        await subscription.$query().patchAndFetch({
          usageUpdatedAt: null,
        });
      });

      it("returns the correct threshold", async () => {
        const threshold = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: true,
        });
        expect(threshold).toBe(50);
      });
    });

    describe("with previous usage already above threshold", () => {
      beforeEach(async () => {
        await subscription.$query().patchAndFetch({
          usageUpdatedAt: new Date(now.getTime() - 2000).toISOString(),
        });
      });

      it("returns null", async () => {
        const threshold = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: true,
        });
        expect(threshold).toBeNull();

        const thresholdWihoutPreviousUsage = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: false,
        });
        expect(thresholdWihoutPreviousUsage).toBe(50);
      });
    });

    describe("with charged test minutes", () => {
      // 251 of screenshots, half the limit, and 250 of test minutes.
      beforeEach(async () => {
        await subscription.$query().patch({
          includedTestMinutes: 100,
          additionalTestMinutePrice: 0.5,
        });
        await countTestMinutes({
          projectId: project.id,
          minutes: 600,
          ranAt: new Date(now.getTime() - 5000),
          countedAt: new Date(now.getTime() - 3000),
        });
      });

      it("counts them with the screenshots, as one amount", async () => {
        await expect(
          getSpendLimitThreshold({ account, comparePreviousUsage: true }),
        ).resolves.toBe(100);
        await expect(checkIsBlockedBySpendLimit(account)).resolves.toBe(true);
      });

      it("reads the previous usage before the runs counted since", async () => {
        // Started before the last update, analyzed after it.
        const manager = account.$getSubscriptionManager();
        await expect(
          manager.getAdditionalTestMinutes({ to: "previousUsage" }),
        ).resolves.toEqual({ count: 0, cost: 0 });
        await expect(manager.getAdditionalTestMinutes()).resolves.toEqual({
          count: 500,
          cost: 250,
        });
      });

      it("leaves them out without a price", async () => {
        await subscription.$query().patch({ additionalTestMinutePrice: null });
        await expect(
          getSpendLimitThreshold({ account, comparePreviousUsage: true }),
        ).resolves.toBe(50);
        await expect(checkIsBlockedBySpendLimit(account)).resolves.toBe(false);
      });
    });

    describe("with two thresholds reached", () => {
      beforeEach(async () => {
        await factory.ScreenshotBucket.createMany(2, [
          {
            createdAt: new Date(now.getTime() - 3000).toISOString(),
            projectId: project.id,
            complete: true,
            screenshotCount: 10000,
          },
        ]);
      });

      it("returns the highest threshold reached", async () => {
        const threshold = await getSpendLimitThreshold({
          account,
          comparePreviousUsage: true,
        });
        expect(threshold).toBe(100);
      });
    });
  });
});
