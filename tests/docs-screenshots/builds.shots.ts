import { expect, type Page } from "@playwright/test";

import { formatTestId } from "../../apps/backend/src/util/test-id";
import {
  FLAKY,
  lookup,
  REGRESSED,
  seedBuilds,
  seedExplanations,
  type BuildsSeed,
} from "./builds.seed";
import { resetDatabase } from "./database";
import { around, card, rest, test } from "./fixtures";
import type { PageName } from "./shop-pages";

const PROJECT_URL = "/acme/storefront";
const WINDOW = { width: 1440, height: 810 };

let seed: BuildsSeed;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  await resetDatabase();
  seed = await seedBuilds(browser);
});

async function openSnapshot(
  page: Page,
  name: PageName,
  seeded: BuildsSeed["latest"] = seed.latest,
) {
  const { build, diffs } = seeded;
  await page.goto(
    `${PROJECT_URL}/builds/${build.number}/${lookup(diffs, name).id}`,
  );
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

async function openOverview(page: Page, seeded: BuildsSeed["latest"]) {
  await page.goto(`${PROJECT_URL}/builds/${seeded.build.number}`);
  await expect(page.getByRole("heading", { name: "Reviewers" })).toBeVisible();
}

/** Picks rows of a menu that stays open, opening it again when it did not. */
async function pickDisplayOptions(page: Page, names: string[]) {
  const menu = page.getByRole("dialog", { name: "Display options" });
  for (const name of names) {
    if (!(await menu.isVisible())) {
      await page.getByRole("button", { name: "Display options" }).click();
    }
    await page.getByText(name, { exact: true }).click();
  }
  await page.keyboard.press("Escape");
}

test("builds list 1c05680bba57d079cfe4fbe60437cb0d.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, { width: 1440, height: 840 });
  await page.goto(`${PROJECT_URL}/builds`);
  await expect(
    page.getByText("Winter sale prices and banner").first(),
  ).toBeVisible();
  await save(page);
});

test("tests dashboard 0e272203e4b55b8d11f669564169009f.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, { width: 1440, height: 840 });
  await page.goto(`${PROJECT_URL}/tests`);
  await expect(page.getByText(FLAKY)).toBeVisible();
  await save(page);
});

for (const [file, name] of [
  ["test page example 44fb44458d2d5a457bad6eb9d6ddb29c.png", FLAKY],
  ["test page regressed.png", REGRESSED],
] as const) {
  test(file, async ({ open, save }) => {
    const page = await open(seed.ada, { width: 1440, height: 900 });
    const testId = formatTestId({
      projectName: "storefront",
      testId: lookup(seed.tests, name).id,
    });
    await page.goto(`${PROJECT_URL}/tests/${testId}`);
    await expect(
      page.getByRole("heading", { name: /Changes/ }).first(),
    ).toBeVisible();
    await save(page);
  });
}

test.describe("deployments", () => {
  const openDeployments = async (page: Page) => {
    await page.goto(`${PROJECT_URL}/deployments`);
    const row = page
      .locator("[data-index]")
      .filter({ hasText: "storybook.acme.com" });
    await expect(row).toBeVisible();
    return row;
  };
  const size = { width: 1560, height: 840 };

  test("deployments list bfd87fd3af8ea82b72b991367db01f21.png", async ({
    open,
    save,
  }) => {
    const page = await open(seed.ada, size);
    await openDeployments(page);
    await save(page);
  });

  test("current badge 7aa0a8c7aa6a6620e66362fdf1be7155.png", async ({
    open,
    save,
  }) => {
    const page = await open(seed.ada, size);
    const row = await openDeployments(page);
    const older = page.locator("[data-index]").filter({ hasText: "h5tq0wza2" });
    await save(page, await around(page, [row, older], 2));
  });

  test("deployment-urls.png", async ({ open, save }) => {
    const page = await open(seed.ada, size);
    const row = await openDeployments(page);
    await save(page, await around(page, [row], 0));
  });
});

test("json comparison d95543132bde0693cbb86877d840113a.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, { width: 1440, height: 760 });
  await page.goto("/acme/api/builds/12");
  await page.getByRole("button", { name: /^Review changes/ }).click();
  await expect(
    page.getByRole("heading", { name: "GET /products.json" }),
  ).toBeVisible();
  await rest(page);
  await save(page);
});

test("review-build-details.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1440, height: 1000 });
  await page.goto(`${PROJECT_URL}/builds/${seed.latest.build.number}`);
  await page.getByText("More details", { exact: true }).click();
  await rest(page);
  await save(page, await around(page, [card(page, "Context")]));
});

test("review-build-overview.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  // Grace is on the build too: the header shows who else is.
  const other = await open(seed.grace, WINDOW);
  await openSnapshot(other, "home.png");
  await openSnapshot(page, "product.png");
  await rest(page);
  await save(page);
});

test("review-presence-user-card.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  // Her card gives the local time of the window she has open.
  const other = await open(seed.grace, {
    ...WINDOW,
    timezoneId: "Asia/Kolkata",
  });
  await openSnapshot(other, "product.png");
  await openOverview(page, seed.latest);
  const name = card(page, "Reviewers").getByText("Grace Hopper");
  // Scrolling closes the card, so the name is in place before it opens.
  await name.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await name.hover();
  const localTime = page.getByText(/local time$/);
  await expect(localTime).toBeVisible();
  await save(
    page,
    await around(page, [name, localTime], {
      top: 110,
      right: 180,
      bottom: 24,
      left: 60,
    }),
  );
});

test("review-status-menu.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.getByRole("button", { name: /^\d+ snapshots$/ }).click();
  await rest(page);
  await save(page, { x: 0, y: 64, width: 480, height: 250 });
});

test("review-view-menu.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.getByRole("button", { name: /^View mode/ }).click();
  await rest(page);
  await save(page, { x: 960, y: 64, width: 480, height: 250 });
});

test("review-display-settings.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.getByRole("button", { name: "Display settings" }).click();
  await rest(page);
  await save(page, { x: 960, y: 64, width: 480, height: 340 });
});

test("review-agent-menu.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.getByRole("button", { name: "Hand to an agent" }).click();
  await page.getByText("Review build with…", { exact: true }).hover();
  await save(page, { x: 900, y: 0, width: 540, height: 300 });
});

test("review-journey-drawer.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "checkout/payment.png");
  await page.getByRole("button", { name: "Journey" }).click();
  await rest(page);
  await save(page);
});

test("review-snapshot-list-by-test.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "checkout/payment.png");
  await pickDisplayOptions(page, ["Test", "Names"]);
  await rest(page);
  await save(page);
});

test("review-layout-shift.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1440, height: 760 });
  await openSnapshot(page, "home.png");
  await page.locator("button:has(.lucide-panel-right)").click();
  await rest(page);
  await save(page);
});

test("flaky indicator 8b0a3212a9d038be252e87cea60354d8.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, FLAKY);
  await save(
    page,
    await around(
      page,
      [card(page, "Change"), card(page, "Snapshot insights")],
      {
        top: 5,
        right: 12,
        bottom: 5,
        left: 12,
      },
    ),
  );
});

test("screenshot-actions-menu.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.locator("button:has(.lucide-ellipsis-vertical)").first().click();
  await page.getByText("Copy", { exact: true }).hover();
  await save(page, { x: 476, y: 572, width: 450, height: 160 });
});

test("filter button 2 3476f14b8e3670b8e55d112ce91efa7b.png", async ({
  open,
  save,
}) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  const filter = page.locator(
    "button:has(.lucide-funnel), button:has(.lucide-filter)",
  );
  await filter.first().click();
  await page.getByText("Snapshot tag", { exact: true }).hover();
  await page.getByText("sale", { exact: true }).last().click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await filter.first().click();
  await page.getByText("Test tag", { exact: true }).last().hover();
  await save(page, { x: 0, y: 65, width: 640, height: 240 });
});

test("review-comment-on-screenshot.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Layout shift" }).click();
  await page.getByRole("button", { name: "Changes overlay" }).click();
  const pin = page.getByRole("button", {
    name: "Open comment from Grace Hopper",
  });
  await pin.click();
  const thread = page.getByRole("dialog", {
    name: "Comment from Grace Hopper",
  });
  await expect(thread).toBeVisible();
  await rest(page);
  await save(
    page,
    await around(page, [pin, thread], {
      top: 90,
      right: 8,
      bottom: 60,
      left: 210,
    }),
  );
});

test("review-request-reviewers.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openOverview(page, seed.failed);
  await page.getByRole("button", { name: "Add reviewer" }).click();
  const members = page.getByRole("listbox", { name: "Project members" });
  await expect(members).toBeVisible();
  await save(page, await around(page, [card(page, "Reviewers"), members]));
});

test("review-popover.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "product.png");
  const accept = page.getByRole("button", { name: "Accept", exact: true });
  const submit = page.getByRole("button", { name: /^Submit review/ });
  await accept.click();
  await expect(submit).toContainText("1/8");
  await accept.click();
  await expect(submit).toContainText("2/8");
  await submit.click();
  const popover = page.getByRole("dialog", { name: "Submit review" });
  await expect(popover).toBeVisible();
  await rest(page);
  await save(page, await around(page, [popover], 2));
});

test("baseline-eligibility-chip.png", async ({ open, save }) => {
  const page = await open(seed.ada, WINDOW);
  await openSnapshot(page, "home.png", seed.failed);
  await page.getByText("Changes detected", { exact: true }).first().hover();
  await save(page, { x: 0, y: 37, width: 600, height: 240 });
});

test("baseline-eligibility-info-panel.png", async ({ open, save }) => {
  const page = await open(seed.ada, { width: 1440, height: 1000 });
  await page.goto(`${PROJECT_URL}/builds/${seed.failed.build.number}`);
  await page.getByText("More details", { exact: true }).click();
  const term = page.getByText("Baseline eligibility", { exact: true });
  await rest(page);
  await save(
    page,
    await around(page, [term, term.locator("xpath=following-sibling::*[1]")]),
  );
});

/** Last in the file: the explanations show on every page of build 128. */
test.describe("explanations", () => {
  test.beforeAll(() => seedExplanations(seed));

  test("explanations-on-overview.png", async ({ open, save }) => {
    const page = await open(seed.ada, { width: 1440, height: 1200 });
    await openOverview(page, seed.latest);
    await rest(page);
    await save(page, await around(page, [card(page, "Explanations")]));
  });

  test("explanation-on-snapshot.png", async ({ open, save }) => {
    const page = await open(seed.ada, WINDOW);
    await openSnapshot(page, "home.png");
    await expect(
      page.getByText("The winter sale adds a banner above the header"),
    ).toBeVisible();
    await rest(page);
    await save(page);
  });
});
