import { expect, type Page } from "@playwright/test";

import { createJourneyScenario } from "../apps/backend/src/database/seeds";
import { loggedTest } from "./logged-test";
import {
  ensureTeamOwner,
  phonePageScreenshot,
  pickDisplayOption,
  screenshot,
  waitForDiffListToSettle,
  withPhonePage,
} from "./util";

/** Takes a group back from the toast that confirms it. */
async function undoFromToast(page: Page, message: string) {
  await page
    .locator("[data-sonner-toast]")
    .filter({ hasText: message })
    .getByRole("button", { name: "Undo" })
    .click();
}

/** What is reviewed out of what is up for review, as the header counts it. */
function getReviewProgress(page: Page) {
  return page.getByRole("button", { name: /^Submit review/ });
}

loggedTest(
  "approves the snapshots of a status at once",
  async ({ page, auth, team, project, builds }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await page.goto(
      `/${team.account.slug}/${project.name}/builds/${builds.diffDetectedBuild.number}`,
    );
    const list = page.getByTestId("diff-list-scroller");
    const current = list.locator("[aria-current]");
    const progress = getReviewProgress(page);

    await expect(list.getByRole("button", { name: /^Changed/ })).toBeVisible();
    await page.keyboard.press("2");
    await expect(page.getByText("1 / 6", { exact: true })).toBeVisible();
    const firstChangedURL = page.url();

    // Approving another group leaves the snapshot in view where it is.
    await list.getByRole("button", { name: "Approve 8 snapshots" }).click();
    await expect(progress).toContainText("8/16");
    await expect(page).toHaveURL(firstChangedURL);
    await expect(list.getByRole("button", { name: /^Accepted/ })).toBeVisible();
    await undoFromToast(page, "8 snapshots approved");
    await expect(progress).toContainText("0/16");
    await expect(page).toHaveURL(firstChangedURL);

    // Approving the group of the snapshot in view moves on to the next one. The
    // next group takes its place under the pointer, where the second click of a
    // double click lands.
    await list.getByRole("button", { name: "Approve 6 snapshots" }).dblclick();
    await expect(progress).toContainText("6/16");
    await expect(page).not.toHaveURL(firstChangedURL);
    await expect(page.getByText("1 / 8", { exact: true })).toBeVisible();
    await expect(
      list.getByRole("button", { name: "Approve 8 snapshots" }),
    ).toBeVisible();

    // Undone from the toast, it comes back to where the reviewer was.
    await undoFromToast(page, "6 snapshots approved");
    await expect(progress).toContainText("0/16");
    await expect(page).toHaveURL(firstChangedURL);

    // From the keyboard, the last group done opens the review.
    await page.keyboard.press("Shift+Y");
    await expect(progress).toContainText("6/16");
    await expect(page.getByText("1 / 8", { exact: true })).toBeVisible();
    await page.keyboard.press("Shift+Y");
    await expect(progress).toContainText("14/16");
    await expect(page.getByText("1 / 2", { exact: true })).toBeVisible();
    await expect(current).toBeVisible();
    await page.keyboard.press("Shift+Y");
    await expect(
      page.getByRole("dialog", { name: "Submit your review" }),
    ).toBeVisible();
  },
);

loggedTest(
  "approves what is left to review in a test",
  async ({ page, auth, team, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const { build } = await createJourneyScenario({ projectId: project.id });
    await page.goto(
      `/${team.account.slug}/${project.name}/builds/${build.number}`,
    );
    const list = page.getByTestId("diff-list-scroller");
    const progress = getReviewProgress(page);
    await pickDisplayOption(page, "Test");
    await pickDisplayOption(page, "Names");

    // A test keeps its place once approved, and its button takes it back.
    const approveSettings = list.getByRole("button", {
      name: "Approve 1 snapshot",
    });
    await approveSettings.click();
    await expect(progress).toContainText("1/3");
    await expect(approveSettings).toHaveAttribute("aria-pressed", "true");
    await approveSettings.click();
    await expect(progress).toContainText("0/3");
    await approveSettings.click();
    await expect(progress).toContainText("1/3");

    // A rejected snapshot stays rejected: only the other one is approved.
    await list.getByText("checkout/payment.png").click();
    await page.keyboard.press("n");
    const note = page.getByRole("dialog");
    await expect(note).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(note).toBeHidden();
    await expect(progress).toContainText("2/3");
    await expect(
      list.getByRole("button", { name: "Approve 1 left" }),
    ).toBeVisible();
    await waitForDiffListToSettle(page);
    await screenshot(page, "build-approve-group", {
      replacements: { [team.account.slug]: "acme" },
    });
    await list.getByRole("button", { name: "Approve 1 left" }).click();
    await expect(
      page.getByRole("dialog", { name: "Submit your review" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(progress).toContainText("3/3");
    await expect(
      list.getByRole("button", { name: "Approve 2 snapshots" }),
    ).toBeDisabled();
  },
);

loggedTest(
  "approves a group from the list on a phone",
  async ({ page, auth, team, project, builds }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await withPhonePage(page, async (phonePage) => {
      await phonePage.goto(
        `/${team.account.slug}/${project.name}/builds/${builds.diffDetectedBuild.number}`,
      );
      await phonePage
        .getByRole("button", { name: "Browse test failures" })
        .click();
      await phonePage
        .getByRole("button", { name: /open the snapshots list$/ })
        .click();
      const list = phonePage.getByRole("dialog", { name: "Snapshots" });
      // It opens by scrolling to the snapshot in view: a click meanwhile can make
      // Playwright scroll it back.
      await waitForDiffListToSettle(phonePage);
      await list.getByRole("button", { name: "Approve 6 snapshots" }).click();
      await expect(list.getByText("6 / 16 reviewed")).toBeVisible();

      // The list stays open, and the toast can be reached over it.
      await undoFromToast(phonePage, "6 snapshots approved");
      await expect(list.getByText("0 / 16 reviewed")).toBeVisible();
      await phonePageScreenshot(phonePage, "build-phone-approve-group", {
        fullPage: false,
      });
    });
  },
);
