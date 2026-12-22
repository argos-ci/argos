import { expect } from "@playwright/test";

import {
  createTestCaseScenario,
  createTestRunScenario,
} from "../apps/backend/src/database/seeds";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner } from "./util";

loggedTest.beforeEach(async ({ auth, team }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
});

// No screenshots: the charts end today, and the stories cover every state.
loggedTest("test insights", async ({ page, team, project }) => {
  await page.goto(`/${team.account.slug}/${project.name}/builds`);
  await page.getByRole("tab", { name: "Test insights" }).click();
  await expect(
    page.getByRole("heading", { name: "No test runs in the last 30 days" }),
  ).toBeVisible();

  await createTestRunScenario({ projectId: project.id });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Test insights" }),
  ).toBeVisible();
  // Suites take different times: each has its line, and no figure mixes them.
  await expect(page.getByText("e2e, the slowest suite")).toBeVisible();
  await expect(page.locator(".recharts-line")).toHaveCount(2);
  // e2e balances: what a run takes next to what it would have taken.
  const gain = page.getByRole("region", {
    name: "Time balancing saves on e2e",
  });
  await expect(
    gain.getByRole("heading", { name: "2m 30s faster per run" }),
  ).toBeVisible();
  await expect(gain).toContainText("8m 30s");
  // What the ten runs of e2e saved.
  await expect(page.getByText("25m", { exact: true })).toBeVisible();
  await expect(page.getByText("20 of 1,000 passed on a retry")).toBeVisible();
  // unit is the only suite left to balance.
  const potential = page.getByRole("region", {
    name: "Time balancing would save on unit",
  });
  await expect(
    potential.getByRole("heading", { name: "45s to save per run" }),
  ).toBeVisible();
  await expect(page.getByText("vitest.config.ts")).toBeVisible();
  await expect(page.getByText("playwright.config.ts")).toBeHidden();

  await page.getByRole("combobox", { name: "Suite" }).click();
  await page.getByRole("option", { name: "e2e" }).click();
  await expect(page).toHaveURL(/suite=e2e/);
  await expect(page.getByText("20 of 500 passed on a retry")).toBeVisible();
  await expect(page.getByText("Time saved", { exact: true })).toBeVisible();
  await expect(gain).toBeVisible();
  await expect(potential).toBeHidden();

  await page.getByRole("combobox", { name: "Suite" }).click();
  await page.getByRole("option", { name: "unit" }).click();
  await expect(potential).toContainText("Balancing is off");
  await expect(potential).toContainText("With balancing (estimate)");
  await expect(gain).toBeHidden();
});

loggedTest(
  "test insights: rankings and history",
  async ({ page, team, project }) => {
    await createTestCaseScenario({ projectId: project.id });
    await page.goto(`/${team.account.slug}/${project.name}/test-insights`);
    const rankings = page.getByRole("region", { name: "Tests" });
    const tests = rankings.getByRole("link");

    await expect(tests).toHaveCount(4);
    await expect(tests.first()).toContainText("tests/checkout.spec.ts");
    await rankings.getByRole("tab", { name: "Slowest tests" }).click();
    await expect(tests).toHaveCount(5);
    await expect(tests.first()).toContainText("completes a purchase");
    await expect(tests.first()).toContainText("firefox");
    await expect(tests.first()).toContainText("20s");

    await rankings.getByRole("tab", { name: "Flaky tests 1" }).click();
    await expect(tests).toHaveCount(1);
    await expect(tests).toContainText("applies a discount code");
    await expect(tests).toContainText("2 of 3");
    await rankings.getByRole("combobox", { name: "Variant" }).click();
    await page.getByRole("option", { name: "firefox" }).click();
    await expect(
      rankings.getByRole("heading", { name: "No flaky tests" }),
    ).toBeVisible();

    // The variants of a suite don't apply to another.
    await page.getByRole("combobox", { name: "Suite" }).click();
    await page.getByRole("option", { name: "unit" }).click();
    await expect(page).not.toHaveURL(/variant=/);
    await rankings.getByRole("tab", { name: "Slowest tests" }).click();
    await expect(tests).toHaveCount(1);
    await expect(tests).toContainText("rounds to the cent");
    await expect(tests).toContainText("40ms");
    await expect(
      rankings.getByRole("combobox", { name: "Variant" }),
    ).toBeHidden();

    await page.getByRole("combobox", { name: "Suite" }).click();
    await page.getByRole("option", { name: "All suites" }).click();
    await rankings.getByRole("tab", { name: "Failing tests 1" }).click();
    await expect(tests).toHaveCount(1);
    await tests.click();
    await expect(
      page.getByRole("heading", { name: "redirects to the page asked for" }),
    ).toBeVisible();
    await expect(
      page.getByText("e2e suite · chromium · tests/login.spec.ts › Login"),
    ).toBeVisible();
    await expect(page.getByText("1 run failed")).toBeVisible();
    const runs = page.getByRole("region", { name: "Runs" }).getByRole("row");
    await expect(runs).toHaveCount(3);
    await page.getByRole("combobox", { name: "Result" }).click();
    await page.getByRole("option", { name: "Failed" }).click();
    await expect(runs).toHaveCount(1);
    await expect(runs).toContainText("aaaaaaa");

    await page.getByRole("link", { name: "Test insights" }).click();
    await expect(rankings).toBeVisible();
  },
);
