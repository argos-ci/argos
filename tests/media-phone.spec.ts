import { expect } from "@playwright/test";

import { createMediaScenario } from "../apps/backend/src/database/seeds";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, phonePageScreenshot, withPhonePage } from "./util";

loggedTest(
  "view a shared media on a phone",
  async ({ page, auth, team, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    // Uploaded oldest first: dashboard.png, the checkout.png pair, then
    // checkout-flow.mp4.
    const media = await createMediaScenario({
      projectId: project.id,
      commentAuthorId: auth.user.id,
      withPullRequest: true,
    });
    await withPhonePage(page, async (phonePage) => {
      const capture = (name: string) =>
        phonePageScreenshot(phonePage, `media-phone-${name}`, {
          fullPage: false,
        });

      await phonePage.goto(`/m/${media.after.shareToken}`);

      // The name in the bar, with where it stands in the pull request, which
      // version is on screen and its size.
      const name = phonePage.getByRole("heading", { level: 1 });
      await expect(name).toHaveText("checkout.png");
      await expect(phonePage.getByText("2 of 3 · v2 · 375×1024")).toBeVisible();
      // One half at a time: the "after", named on the picture.
      const after = phonePage.getByRole("img", {
        name: "checkout.png (after)",
      });
      const before = phonePage.getByRole("img", {
        name: "checkout.png (before)",
      });
      await expect(after).toBeVisible();
      await expect(before).toBeHidden();
      const side = (label: string) =>
        phonePage.getByRole("button", { name: `Side: ${label}`, exact: true });
      await expect(side("After")).toBeVisible();
      // Argos compared the pair, so the dock steps through the changes.
      await expect(
        phonePage.getByRole("button", { name: /^Next change/ }),
      ).toBeVisible();
      await capture("share");

      // Held, the other half shows; let go, the "after" is back.
      const hold = phonePage.getByRole("button", {
        name: "Hold to see the other side",
      });
      await hold.dispatchEvent("pointerdown", { pointerId: 1 });
      await expect(side("Before")).toBeVisible();
      await expect(before).toBeVisible();
      await hold.dispatchEvent("pointerup", { pointerId: 1 });
      await expect(side("After")).toBeVisible();

      // The label on the picture opens the choice.
      await side("After").click();
      await capture("side-menu");
      await phonePage
        .getByRole("option", { name: "Before", exact: true })
        .click();
      await expect(before).toBeVisible();
      await side("Before").click();
      await phonePage
        .getByRole("option", { name: "After", exact: true })
        .click();
      await expect(after).toBeVisible();

      // What the desktop sidebar says, in a sheet: the media and what can be
      // done with it, then its discussion.
      await phonePage
        .getByRole("button", { name: "Details", exact: true })
        .click();
      const details = phonePage.getByRole("dialog", { name: "Details" });
      await expect(
        details.getByRole("button", { name: "Copy link" }),
      ).toBeVisible();
      await expect(
        details.getByRole("heading", { name: "Versions" }),
      ).toBeVisible();
      await capture("details");
      await details.getByRole("tab", { name: "Activity" }).click();
      await expect(
        details.getByText("The primary button is misaligned here."),
      ).toBeVisible();
      await capture("activity");
      await phonePage.keyboard.press("Escape");
      await expect(details).toBeHidden();

      // The name opens the pull request's media, which picks one and steps
      // aside.
      await phonePage
        .getByRole("button", { name: /open the pull request media$/ })
        .click();
      const list = phonePage.getByRole("dialog", {
        name: "Pull request media",
      });
      await expect(list.getByText("checkout-flow.mp4")).toBeVisible();
      await capture("list");
      await list.getByText("dashboard.png", { exact: true }).click();
      await expect(list).toBeHidden();
      await expect(phonePage).toHaveURL(`/m/${media.solo.shareToken}`);
      await expect(name).toHaveText("dashboard.png");

      // Each side of the picture is a button to the neighbouring media, and
      // the first one has nothing before it.
      await expect(
        phonePage.getByRole("button", { name: "Previous media" }),
      ).toBeHidden();
      await phonePage.getByRole("button", { name: "Next media" }).click();
      await expect(phonePage).toHaveURL(`/m/${media.after.shareToken}`);
      await expect(name).toHaveText("checkout.png");
    });
  },
);
