import { expect } from "@playwright/test";

import { createTestRunScenario } from "../apps/backend/src/database/seeds";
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
  await expect(gain).toContainText("2m 30s");
  await expect(gain).toContainText("8m 30s");
  // What the three runs of e2e saved.
  await expect(page.getByText("7m 30s", { exact: true })).toBeVisible();
  await expect(page.getByText("6 of 300 passed on a retry")).toBeVisible();
  // unit is the only suite left to balance.
  const balancing = page.getByRole("heading", {
    name: "Balance your shards to save about 45s a run",
  });
  await expect(balancing).toBeVisible();
  await expect(page.getByText("vitest.config.ts")).toBeVisible();
  await expect(page.getByText("playwright.config.ts")).toBeHidden();

  await page.getByRole("combobox", { name: "Suite" }).click();
  await page.getByRole("option", { name: "e2e" }).click();
  await expect(page).toHaveURL(/suite=e2e/);
  await expect(page.getByText("6 of 150 passed on a retry")).toBeVisible();
  await expect(page.getByText("Time saved", { exact: true })).toBeVisible();
  await expect(gain).toBeVisible();
  await expect(balancing).toBeHidden();

  await page.getByRole("combobox", { name: "Suite" }).click();
  await page.getByRole("option", { name: "unit" }).click();
  await expect(page.getByText("Balancing is off")).toBeVisible();
  await expect(gain).toBeHidden();
  await expect(page.getByText("With balancing (estimate)")).toBeVisible();
  await expect(balancing).toBeVisible();
});
