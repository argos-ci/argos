import { devices, expect, type Page } from "@playwright/test";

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

      // Swiping the picture moves through the snapshots, as in a gallery.
      const swiped = await name.textContent();
      const stage = phonePage.getByRole("button", { name: /^Side: / });
      const box = await stage.boundingBox();
      if (!box) {
        throw new Error("The side label should be on screen");
      }
      const y = box.y - 120;
      const cdp = await context.newCDPSession(phonePage);
      const touch = (type: string, x?: number) =>
        cdp.send("Input.dispatchTouchEvent", {
          type: type as "touchStart",
          touchPoints: x === undefined ? [] : [{ x, y }],
        });
      await touch("touchStart", 300);
      await touch("touchMove", 200);
      await touch("touchMove", 100);
      await touch("touchEnd");
      await expect(name).not.toHaveText(swiped ?? "");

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
