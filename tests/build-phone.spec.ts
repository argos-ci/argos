import { devices, expect, type Page } from "@playwright/test";

import { ScreenshotDiff } from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, screenshot } from "./util";

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];

loggedTest(
  "review a build on a phone",
  async ({ page, auth, team, project, builds }) => {
    loggedTest.skip(
      loggedTest.info().project.name !== "chromium",
      "Only Chromium emulates a phone",
    );
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const browser = page.context().browser();
    if (!browser) {
      throw new Error("The page should belong to a launched browser");
    }
    const context = await browser.newContext({
      ...phone,
      // The sheets spring from JS, which screenshots do not fast-forward as
      // they do CSS animations: reduced, they land at once.
      reducedMotion: "reduce",
      storageState: await page.context().storageState(),
    });
    try {
      const phonePage = await context.newPage();
      const capture = (target: Page, name: string) =>
        screenshot(target, `build-phone-${name}`, {
          fullPage: false,
          // The context is a phone already: the viewport is stated so the
          // helper does not capture the phone layout a second time.
          viewports: [phone.viewport],
        });

      const number = builds.diffDetectedBuild.number;
      await phonePage.goto(
        `/${team.account.slug}/${project.name}/builds/${number}`,
      );
      const start = phonePage.getByRole("button", {
        name: "Browse test failures",
      });
      await expect(start).toBeVisible();
      await screenshot(phonePage, "build-phone-overview", {
        viewports: [phone.viewport],
        replacements: { [team.account.slug]: "acme" },
      });

      // The build is ruled on from its overview, without opening a snapshot.
      await phonePage.getByRole("button", { name: "Submit review" }).click();
      const overviewReview = phonePage.getByRole("dialog", {
        name: "Submit your review",
      });
      await expect(overviewReview).toBeVisible();
      await phonePage.keyboard.press("Escape");
      await expect(overviewReview).toBeHidden();

      await start.click();

      // The snapshot, and the dock under it.
      const accept = phonePage.getByRole("button", { name: "Accept" });
      await expect(accept).toBeVisible();

      // The snapshot's name opens the list, which picks one and steps aside.
      const openList = phonePage.getByRole("button", {
        name: /open the snapshots list$/,
      });
      await openList.click();
      const list = phonePage.getByRole("dialog", { name: "Snapshots" });
      await expect(list).toBeVisible();
      await capture(phonePage, "list");
      await list.getByText("penelope-argos.jpg", { exact: true }).click();
      await expect(list).toBeHidden();
      await expect(accept).toBeEnabled();
      await capture(phonePage, "snapshot");

      // The dock's icon shows the other side while it is held; the label on
      // the picture says which side is on screen and opens the choice.
      const side = (name: string) =>
        phonePage.getByRole("button", { name: `Side: ${name}`, exact: true });
      const hold = phonePage.getByRole("button", {
        name: "Hold to see the other side",
      });
      await hold.dispatchEvent("pointerdown", { pointerId: 1 });
      await expect(side("Baseline")).toBeVisible();
      await hold.dispatchEvent("pointerup", { pointerId: 1 });
      await expect(side("Changes")).toBeVisible();
      await side("Changes").click();
      await capture(phonePage, "side-menu");
      await phonePage
        .getByRole("option", { name: "Changes", exact: true })
        .click();
      await expect(side("Changes")).toBeVisible();

      await phonePage
        .getByRole("button", { name: "Details", exact: true })
        .click();
      const details = phonePage.getByRole("dialog", { name: "Details" });
      await expect(details.getByText("Browser", { exact: true })).toBeVisible();
      await capture(phonePage, "details");
      await details.getByRole("tab", { name: "Activity" }).click();
      await expect(details.getByText("Reviewers")).toBeVisible();
      await capture(phonePage, "activity");
      await phonePage.keyboard.press("Escape");
      await expect(details).toBeHidden();

      // Ruling on a snapshot moves on to the next one.
      const name = phonePage.getByRole("heading", { level: 1 });
      await expect(name).toHaveText("penelope-argos.jpg");
      await accept.click();
      await expect(name).not.toHaveText("penelope-argos.jpg");

      // Each side of the picture is a button to the neighbouring snapshot.
      const before = await name.textContent();
      await phonePage.getByRole("button", { name: "Next snapshot" }).click();
      await expect(name).not.toHaveText(before ?? "");

      // The review is submitted from the list, where it is seen as a whole.
      await openList.click();
      await list.getByRole("button", { name: "Submit review" }).click();
      const review = phonePage.getByRole("dialog", {
        name: "Submit your review",
      });
      await expect(
        review.getByRole("button", { name: "Approve" }),
      ).toBeVisible();
      await capture(phonePage, "review");
    } finally {
      await context.close();
    }
  },
);

loggedTest(
  "shows the only picture of a new or removed snapshot on a phone",
  async ({ page, auth, team, project, builds }) => {
    loggedTest.skip(
      loggedTest.info().project.name !== "chromium",
      "Only Chromium emulates a phone",
    );
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const buildId = builds.diffDetectedBuild.id;
    const changed = await ScreenshotDiff.query()
      .findOne({ buildId, s3Id: "penelope-diff-transparent.png", score: 0.3 })
      .throwIfNotFound();
    const added = await ScreenshotDiff.query()
      .joinRelated("compareScreenshot")
      .where("screenshot_diffs.buildId", buildId)
      .whereNull("screenshot_diffs.baseScreenshotId")
      .where("compareScreenshot.name", "like", "bear-%")
      .first()
      .throwIfNotFound();
    const removed = await ScreenshotDiff.query()
      .findOne({ buildId, compareScreenshotId: null })
      .throwIfNotFound();
    const browser = page.context().browser();
    if (!browser) {
      throw new Error("The page should belong to a launched browser");
    }
    const context = await browser.newContext({
      ...phone,
      reducedMotion: "reduce",
      storageState: await page.context().storageState(),
    });
    try {
      const phonePage = await context.newPage();
      const open = async (diffId: string) => {
        await phonePage.goto(
          `/${team.account.slug}/${project.name}/builds/${builds.diffDetectedBuild.number}/${diffId}`,
        );
        await expect(
          phonePage.getByRole("button", { name: "Accept" }),
        ).toBeVisible();
      };
      const sideMenu = phonePage.getByRole("button", { name: /^Side: / });
      const hold = phonePage.getByRole("button", {
        name: "Hold to see the other side",
      });

      // Read as the changes by default, a removed snapshot shows its baseline:
      // it has nothing else.
      await open(removed.id);
      await expect(
        phonePage.getByRole("img", { name: "Baseline screenshot" }),
      ).toBeVisible();
      // The card of the side left out has the same title.
      await expect(
        phonePage.getByText("Removed screenshot").filter({ visible: true }),
      ).toBeVisible();
      await expect(sideMenu).toBeHidden();
      await expect(hold).toBeHidden();
      await screenshot(phonePage, "build-phone-removed", {
        fullPage: false,
        viewports: [phone.viewport],
      });

      // The baseline picked on a changed snapshot does not hide a new one.
      await open(changed.id);
      await sideMenu.click();
      await phonePage
        .getByRole("option", { name: "Baseline", exact: true })
        .click();
      await expect(sideMenu).toHaveAccessibleName("Side: Baseline");
      await open(added.id);
      await expect(
        phonePage.getByRole("img", { name: "Changes screenshot" }),
      ).toBeVisible();
      // The card of the side left out has the same title.
      await expect(
        phonePage.getByText("New screenshot").filter({ visible: true }),
      ).toBeVisible();
      await expect(sideMenu).toBeHidden();
      await expect(hold).toBeHidden();
      await screenshot(phonePage, "build-phone-added", {
        fullPage: false,
        viewports: [phone.viewport],
      });

      // The pick stays for the next snapshot that has both sides.
      await open(changed.id);
      await expect(sideMenu).toHaveAccessibleName("Side: Baseline");
    } finally {
      await context.close();
    }
  },
);
