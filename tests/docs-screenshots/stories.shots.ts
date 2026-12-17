import { expect } from "@playwright/test";

import { test } from "./fixtures";

/** Images of components alone, from the Storybook deployed from `main`. */
const STORYBOOK_URL =
  process.env.STORYBOOK_URL ?? "https://storybook.argos-ci.live";

for (const { file, story, width } of [
  {
    file: "automation-recipes.png",
    story: "pages-automation-automationrecipes--recipes",
    width: 420,
  },
  {
    file: "automation-editor.png",
    story: "pages-automation-automationeditor--branched",
    width: 822,
  },
  {
    file: "automation-trigger-conditions.png",
    story: "pages-automation-nodepanel--trigger-with-conditions",
    width: 416,
  },
  {
    file: "required-sign-in-method.png",
    story: "containers-team-enforcedauthmethodcard--google-required",
    width: 720,
  },
]) {
  test(file, async ({ open, save }) => {
    const page = await open(null, { width, height: 960 });
    await page.goto(`${STORYBOOK_URL}/iframe.html?viewMode=story&id=${story}`);
    const root = page.locator("#storybook-root");
    await expect(root).not.toBeEmpty();
    const { bottom } = await root.evaluate((element) =>
      element.getBoundingClientRect().toJSON(),
    );
    const height = Math.round(bottom + 16);
    await page.setViewportSize({ width, height: Math.max(960, height) });
    await save(page, { x: 0, y: 0, width, height });
  });
}
