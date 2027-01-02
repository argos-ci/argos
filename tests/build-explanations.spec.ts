import { expect, type Page } from "@playwright/test";

import { createChangeExplanation } from "../apps/backend/src/change-explanation/write";
import {
  ScreenshotDiff,
  type Build,
} from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import {
  ensureTeamOwner,
  pickDisplayOption,
  screenshot,
  waitForDiffListToSettle,
} from "./util";

async function getDiffIds(build: Build, namePattern: string) {
  const diffs = await ScreenshotDiff.query()
    .select("screenshot_diffs.id")
    .joinRelated("compareScreenshot")
    .where("screenshot_diffs.buildId", build.id)
    .where("compareScreenshot.name", "like", namePattern)
    .orderBy("screenshot_diffs.id");
  return diffs.map((diff) => diff.id);
}

/** Explains the added snapshots as expected, and a change as unexpected. */
async function explainBuild(input: { build: Build; userId: string }) {
  const explanation = { ...input, agent: "claude-code" };
  await createChangeExplanation({
    ...explanation,
    verdict: "expected",
    reason: "New snapshots: the bear page is now tested on every screen size.",
    screenshotDiffIds: await getDiffIds(input.build, "bear-%"),
  });
  await createChangeExplanation({
    ...explanation,
    verdict: "unexpected",
    reason: "The page is taller. Nothing in `layout.css` should move it.",
    screenshotDiffIds: await getDiffIds(input.build, "dummy-375x1440.png"),
  });
}

function getExplanation(page: Page, text: string) {
  return page.getByRole("main").getByRole("listitem").filter({ hasText: text });
}

loggedTest(
  "explained changes are approved together from the build overview",
  async ({ page, auth, team, project, builds }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const build = builds.diffDetectedBuild;
    await explainBuild({ build, userId: auth.user.id });

    await page.goto(
      `/${team.account.slug}/${project.name}/builds/${build.number}/overview`,
    );
    const expected = getExplanation(page, "New snapshots");
    const unexpected = getExplanation(page, "The page is taller");
    await expect(
      expected.getByRole("button", { name: "Open bear-320x1024.jpg" }),
    ).toBeVisible();
    await screenshot(page, "build-explanations");

    await expected.getByRole("button", { name: "Approve 8 changes" }).click();
    await expect(expected.getByText("Approved")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Submit review\s*8\s*\/\s*16$/ }),
    ).toBeVisible();

    // An agent goes on explaining while the reviewer has the page open.
    await createChangeExplanation({
      build,
      userId: auth.user.id,
      agent: "claude-code",
      verdict: "unsure",
      reason: "The page is shorter. Cause not found.",
      screenshotDiffIds: await getDiffIds(build, "dummy-375x720.png"),
    });
    await expect(getExplanation(page, "Cause not found")).toBeVisible();

    await unexpected.getByRole("button", { name: "Review change" }).click();
    const sidebar = page.getByRole("complementary", {
      name: "Snapshot details",
    });
    await expect(sidebar.getByText("The page is taller")).toBeVisible();
    await expect(sidebar.getByText("Unexpected")).toBeVisible();
    await waitForDiffListToSettle(page);
    await screenshot(page, "build-snapshot-explanation");
  },
);

loggedTest(
  "the snapshots are listed by explanation",
  async ({ page, auth, team, project, builds }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const build = builds.diffDetectedBuild;
    await page.goto(
      `/${team.account.slug}/${project.name}/builds/${build.number}/overview`,
    );
    const list = page.getByTestId("diff-list-scroller");
    await expect(
      list.getByRole("button", { name: /^Framework test failures/ }),
    ).toBeVisible();

    // Without an explanation, there is nothing to group by.
    await page.getByRole("button", { name: "Display options" }).click();
    await expect(page.getByRole("option", { name: "Test" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Explanation" })).toHaveCount(
      0,
    );
    await page.keyboard.press("Escape");

    await explainBuild({ build, userId: auth.user.id });
    await createChangeExplanation({
      build,
      userId: auth.user.id,
      agent: "claude-code",
      verdict: "expected",
      reason: "The page is shorter since its footer moved.",
      screenshotDiffIds: await getDiffIds(build, "dummy-375x720.png"),
    });
    await expect(getExplanation(page, "The page is shorter")).toBeVisible();

    await pickDisplayOption(page, "Names");
    await pickDisplayOption(page, "Explanation");
    const headers = list.locator("button[aria-expanded]");
    await expect(headers).toContainText([
      "Framework test failures",
      "Unexpected",
      "No explanation",
      "Expected",
    ]);

    // A change stays in its group once reviewed.
    const expected = headers.filter({ hasText: /^Expected/ });
    const rows = list.locator("[role='button'][data-index]");
    await rows.filter({ hasText: "bear-320x1024.jpg" }).click();
    await expect(
      page.getByRole("heading", { name: "bear-320x1024.jpg" }),
    ).toBeVisible();
    await page.keyboard.press("y");
    await expect(
      page.getByRole("button", { name: /^Submit review\s*1\s*\/\s*16$/ }),
    ).toBeVisible();
    await expect(expected.locator("..")).toContainText(/\/ 9$/);
    await waitForDiffListToSettle(page);
    await screenshot(page, "build-snapshot-list-by-explanation");

    // The others with the same verdict are approved at once.
    await list.getByRole("button", { name: "Approve 8 left" }).click();
    await expect(
      page.getByRole("button", { name: /^Submit review\s*9\s*\/\s*16$/ }),
    ).toBeVisible();

    // The choice outlives the page, and so does the open snapshot's row.
    await page.reload();
    await expect(expected).toBeVisible();
    await expect(list.locator("[aria-current]")).toBeInViewport();
  },
);
