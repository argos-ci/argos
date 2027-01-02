import { describe, expect, test } from "vitest";

import {
  Account,
  Subscription,
  type Plan,
  type Project,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { countTestMinutes } from "@/test-report/testing";

import { claimOverageAlert } from "./overage-alert";

const INCLUDED_SCREENSHOTS = 1000;
const ADDITIONAL_SCREENSHOT_PRICE = 0.5;

type Ctx = {
  plan: Plan;
  /** Team on a usage based plan, without a spend limit. */
  account: Account;
  /** Project of the team, with the included screenshots already used up. */
  project: Project;
};

const withUsageBasedTeam = test.extend<Ctx>({
  plan: async ({}, use) => {
    await setupDatabase();
    const plan = await factory.Plan.create({ usageBased: true });
    await use(plan);
  },
  account: async ({ plan }, use) => {
    const account = await factory.TeamAccount.create();
    const subscriber = await factory.User.create();
    await factory.Subscription.create({
      accountId: account.id,
      planId: plan.id,
      includedScreenshots: INCLUDED_SCREENSHOTS,
      currency: "usd",
      additionalScreenshotPrice: ADDITIONAL_SCREENSHOT_PRICE,
      additionalStorybookScreenshotPrice: ADDITIONAL_SCREENSHOT_PRICE,
      provider: "stripe",
      stripeSubscriptionId: "sub_overage",
      subscriberId: subscriber.id,
      startDate: new Date("2021-01-01").toISOString(),
    });
    await use(account);
  },
  project: async ({ account }, use) => {
    const project = await factory.Project.create({ accountId: account.id });
    await factory.ScreenshotBucket.create({
      projectId: project.id,
      screenshotCount: INCLUDED_SCREENSHOTS,
    });
    await use(project);
  },
});

/** Take enough additional screenshots to add `amount` to the period's cost. */
async function spend(project: Project, amount: number) {
  await factory.ScreenshotBucket.create({
    projectId: project.id,
    screenshotCount: amount / ADDITIONAL_SCREENSHOT_PRICE,
  });
}

/**
 * Claim from a freshly loaded account, as the build job does: the subscription
 * manager caches the cost on the instance.
 */
async function claim(account: Account) {
  const fresh = await Account.query().findById(account.id).throwIfNotFound();
  return claimOverageAlert(fresh);
}

async function getLastThreshold(account: Account) {
  const fresh = await Account.query().findById(account.id).throwIfNotFound();
  return fresh.lastOverageAlertThreshold;
}

describe("claimOverageAlert", () => {
  withUsageBasedTeam(
    "claims nothing below the first threshold",
    async ({ account, project }) => {
      await spend(project, 199.5);
      await expect(claim(account)).resolves.toBeNull();
      await expect(getLastThreshold(account)).resolves.toBeNull();
    },
  );

  withUsageBasedTeam(
    "claims a threshold once",
    async ({ account, project }) => {
      await spend(project, 200);
      await expect(claim(account)).resolves.toEqual({
        threshold: 200,
        currency: "usd",
        spendLimit: null,
        isDefaultSpendLimit: false,
      });
      await expect(getLastThreshold(account)).resolves.toBe(200);
      await expect(claim(account)).resolves.toBeNull();
    },
  );

  withUsageBasedTeam(
    "claims the next threshold as the cost grows",
    async ({ account, project }) => {
      await spend(project, 200);
      await expect(claim(account)).resolves.toEqual({
        threshold: 200,
        currency: "usd",
        spendLimit: null,
        isDefaultSpendLimit: false,
      });
      await spend(project, 300);
      await expect(claim(account)).resolves.toEqual({
        threshold: 500,
        currency: "usd",
        spendLimit: null,
        isDefaultSpendLimit: false,
      });
      await expect(claim(account)).resolves.toBeNull();
    },
  );

  withUsageBasedTeam(
    "adds up screenshots and test minutes",
    async ({ account, project }) => {
      await Subscription.query()
        .where({ accountId: account.id })
        .patch({ includedTestMinutes: 100, additionalTestMinutePrice: 0.5 });
      await spend(project, 150);
      await countTestMinutes({ projectId: project.id, minutes: 199 });
      await expect(claim(account)).resolves.toBeNull();
      await countTestMinutes({ projectId: project.id, minutes: 1 });
      await expect(claim(account)).resolves.toMatchObject({ threshold: 200 });
    },
  );

  withUsageBasedTeam(
    "claims only the highest threshold when several are reached at once",
    async ({ account, project }) => {
      await spend(project, 600);
      await expect(claim(account)).resolves.toEqual({
        threshold: 500,
        currency: "usd",
        spendLimit: null,
        isDefaultSpendLimit: false,
      });
      await expect(claim(account)).resolves.toBeNull();
    },
  );

  withUsageBasedTeam(
    "alerts a team with a spend limit too",
    async ({ account, project }) => {
      await account.$query().patch({
        meteredSpendLimitByPeriod: 5000,
        blockWhenSpendLimitIsReached: true,
      });
      await spend(project, 600);
      await expect(claim(account)).resolves.toMatchObject({
        threshold: 500,
        spendLimit: 5000,
        // The limit a Pro team starts with.
        isDefaultSpendLimit: true,
      });
    },
  );

  withUsageBasedTeam(
    "skips the thresholds a spend limit already covers",
    async ({ account, project }) => {
      await account.$query().patch({ meteredSpendLimitByPeriod: 300 });
      await spend(project, 600);
      await expect(claim(account)).resolves.toMatchObject({ threshold: 200 });
      await expect(claim(account)).resolves.toBeNull();
    },
  );

  withUsageBasedTeam(
    "lets a single concurrent run claim a threshold",
    async ({ account, project }) => {
      await spend(project, 200);
      const alerts = await Promise.all([claim(account), claim(account)]);
      expect(alerts.filter((alert) => alert !== null)).toHaveLength(1);
    },
  );

  withUsageBasedTeam(
    "claims nothing on a flat-rate plan",
    async ({ plan, account, project }) => {
      await plan.$query().patch({ usageBased: false });
      await spend(project, 600);
      await expect(claim(account)).resolves.toBeNull();
    },
  );
});
