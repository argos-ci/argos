import { expect, type Locator, type Page } from "@playwright/test";

import { invariant } from "../../packages/util/src/invariant";
import { resetDatabase } from "./database";
import { around, card, rest, test } from "./fixtures";
import { seedTestInsights, type TestInsightsSeed } from "./test-insights.seed";

const TEST_INSIGHTS_URL = "/acme/storefront/test-insights";

let seed: TestInsightsSeed;

test.beforeAll(async () => {
  // A month of reports goes through the ingest.
  test.setTimeout(600_000);
  await resetDatabase();
  seed = await seedTestInsights();
});

async function openTestInsights(page: Page) {
  await page.goto(TEST_INSIGHTS_URL);
  await expect(
    page.getByRole("heading", { name: "Test insights", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".recharts-line").first()).toBeVisible();
}

/** The window from its top down to an element, in a window that holds it. */
async function downTo(page: Page, locator: Locator, margin: number) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  invariant(box && viewport, "Nothing to take: the element is hidden");
  return {
    x: 0,
    y: 0,
    width: viewport.width,
    height: Math.ceil(box.y + box.height + margin),
  };
}

test("test-insights.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1440, height: 1200 });
  await openTestInsights(page);
  await save(page, await downTo(page, card(page, "Recent runs"), 24));
});

test("test-insights-rankings.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1120, height: 900 });
  await openTestInsights(page);
  const rankings = page.getByRole("region", { name: "Tests" });
  await rankings.getByRole("tab", { name: "Slowest tests" }).click();
  await rest(page);
  await save(page, await around(page, [rankings]));
});

test("test-insights-test-history.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1440, height: 1200 });
  await page.goto(`${TEST_INSIGHTS_URL}/${seed.discountCodeTestId}`);
  await expect(
    page.getByRole("heading", { name: "applies a discount code" }),
  ).toBeVisible();
  await expect(page.locator(".recharts-surface").first()).toBeVisible();
  const runs = page.getByRole("region", { name: "Runs" }).getByRole("row");
  // Down to its edge: the next row starts there.
  await save(page, await downTo(page, runs.nth(4), 0));
});
