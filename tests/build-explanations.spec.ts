import { expect, type Page } from "@playwright/test";

import { createChangeExplanation } from "../apps/backend/src/change-explanation/write";
import {
  ScreenshotDiff,
  type Build,
} from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, screenshot } from "./util";

async function getDiffIds(build: Build, namePattern: string) {
  const diffs = await ScreenshotDiff.query()
    .select("screenshot_diffs.id")
    .joinRelated("compareScreenshot")
    .where("screenshot_diffs.buildId", build.id)
    .where("compareScreenshot.name", "like", namePattern)
    .orderBy("screenshot_diffs.id");
  return diffs.map((diff) => diff.id);
}

function getExplanation(page: Page, text: string) {
  return page.getByRole("main").getByRole("listitem").filter({ hasText: text });
}

loggedTest(
  "explained changes are approved together from the build overview",
  async ({ page, auth, team, project, builds }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const build = builds.diffDetectedBuild;
    const explanation = {
      build,
      userId: auth.user.id,
      agent: "claude-code",
    };
    await createChangeExplanation({
      ...explanation,
      verdict: "expected",
      reason:
        "New snapshots: the bear page is now tested on every screen size.",
      screenshotDiffIds: await getDiffIds(build, "bear-%"),
    });
    await createChangeExplanation({
      ...explanation,
      verdict: "unexpected",
      reason: "The page is taller. Nothing in `layout.css` should move it.",
      screenshotDiffIds: await getDiffIds(build, "dummy-375x1440.png"),
    });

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
      ...explanation,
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
    await screenshot(page, "build-snapshot-explanation");
  },
);
