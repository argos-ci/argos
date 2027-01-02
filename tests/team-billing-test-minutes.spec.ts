import { expect } from "@playwright/test";

import { knex } from "../apps/backend/src/database";
import {
  Account,
  Plan,
  Subscription,
  TestRun,
  TestRunShard,
} from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, screenshot } from "./util";

const MINUTE = 60_000;

loggedTest(
  "team billing - raising the spend limit balances tests again",
  async ({ page, team, auth, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const { slug } = team.account;
    const plan = await Plan.query().insertAndFetch({
      name: "pro",
      includedScreenshots: 35_000,
      includedTestMinutes: 10_000,
      githubPlanId: null,
      stripeProductId: null,
      usageBased: true,
      githubSsoIncluded: false,
      fineGrainedAccessControlIncluded: false,
      samlIncluded: false,
      interval: "month",
    });
    await Account.query()
      .findById(team.account.id)
      .patch({
        forcedPlanId: null,
        stripeCustomerId: `cus_${slug}`,
        meteredSpendLimitByPeriod: 20,
        blockWhenSpendLimitIsReached: true,
      });
    await Subscription.query().insert({
      planId: plan.id,
      accountId: team.account.id,
      provider: "stripe",
      stripeSubscriptionId: `sub_${slug}`,
      subscriberId: auth.user.id,
      startDate: new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString(),
      endDate: null,
      trialEndDate: null,
      paymentMethodFilled: true,
      status: "active",
      currency: "usd",
      flatPrice: 100,
      includedScreenshots: 35_000,
      additionalScreenshotPrice: 0.003,
      additionalTestMinutePrice: 0.0015,
    });
    const [billable, free] = await TestRun.query().insertAndFetch(
      (["billable", "low_gain"] as const).map((billingVerdict) => ({
        projectId: project.id,
        name: billingVerdict === "billable" ? "playwright" : "vitest",
        framework: "playwright",
        shardTotal: 1,
        commit: "029b662f3ae57bae7a215301067262c1e95bbc95",
        branch: "main",
        authSource: "project-token" as const,
        status: "complete" as const,
        billingVerdict,
      })),
    );
    if (!billable || !free) {
      throw new Error("The test runs were not created");
    }
    await TestRunShard.query().insert({
      testRunId: free.id,
      index: 1,
      sha256: "e".repeat(64),
      jobStatus: "complete",
      testDurationMs: 1_840 * MINUTE,
    });
    await knex("billable_test_run_usage").insert({
      testRunId: billable.id,
      projectId: project.id,
      suite: billable.name,
      ranAt: billable.createdAt,
      testDurationMs: 24_310 * MINUTE,
    });

    await page.goto(`/${slug}/settings/billing`);
    const limited = page.getByText("Argos no longer balances its tests");
    await expect(limited).toBeVisible();
    await page.getByText("Show usage by suite").click();
    await expect(
      page.getByText("1,840 free: less than 25% faster"),
    ).toBeVisible();
    await screenshot(page, "team-billing-test-minutes");

    const amount = page.getByRole("spinbutton", { name: "Set amount" });
    await amount.fill("50");
    await page
      .locator("form", { has: amount })
      .getByRole("button", { name: "Save" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Spend Management" });
    await dialog.getByRole("textbox").fill(slug);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(limited).toBeHidden();
    await expect(page.getByText("Additional test minutes cost")).toBeVisible();
  },
);
