import { join } from "node:path";
import {
  test as base,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

import { createSession } from "../../apps/backend/src/auth/session";
import {
  LOGGED_IN_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "../../apps/backend/src/auth/session-cookie";
import argosConfig from "../../apps/backend/src/config";
import type { User } from "../../apps/backend/src/database/models";
import { invariant } from "../../packages/util/src/invariant";
import { serveFiles } from "./files";

type Rect = { x: number; y: number; width: number; height: number };

type Fixtures = {
  /** Opens a window signed in as a user, or signed out. */
  open: (
    user: User | null,
    options: { width: number; height: number; timezoneId?: string },
  ) => Promise<Page>;
  /** Writes the docs image the test is named after. */
  save: (page: Page, clip?: Rect) => Promise<void>;
};

/** A test takes one image of the docs, and is named after its file. */
export const test = base.extend<Fixtures>({
  open: async ({ browser, baseURL }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (user, options) => {
      const { width, height, timezoneId = "Europe/Paris" } = options;
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 2,
        colorScheme: "light",
        locale: "en-US",
        timezoneId,
        ...(baseURL ? { baseURL } : {}),
      });
      contexts.push(context);
      if (user) {
        const { rawToken } = await createSession({
          userId: user.id,
          method: "email",
        });
        const url = argosConfig.get("server.url");
        await context.addCookies([
          { name: SESSION_COOKIE_NAME, value: rawToken, url, httpOnly: true },
          { name: LOGGED_IN_COOKIE_NAME, value: "1", url, httpOnly: false },
        ]);
      }
      const page = await context.newPage();
      // Cloudflare adds it in production: a user's card gives their local time.
      await page.route("**/graphql", (route) =>
        route.continue({
          headers: { ...route.request().headers(), "cf-timezone": timezoneId },
        }),
      );
      // The made-up accounts may belong to someone on GitHub.
      await page.route(/githubusercontent\.com|github\.com\/.*\.png/, (route) =>
        route.abort(),
      );
      await serveFiles(page);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
  // oxlint-disable-next-line no-empty-pattern
  save: async ({}, use, testInfo) => {
    const docsDir = process.env.DOCS_DIR;
    invariant(docsDir, "Set DOCS_DIR to a checkout of argos-ci/docs");
    const path = join(docsDir, "docs/.gitbook/assets", testInfo.title);
    await use(async (page, clip) => {
      await settle(page);
      await page.screenshot({
        path,
        ...(clip ? { clip } : {}),
        ...(path.endsWith(".jpg") ? { quality: 90 } : {}),
      });
    });
  },
});

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // Images, charts and overlays fade in, none with an end to wait for.
  await page.waitForTimeout(1500);
}

/** The box that holds locators, with a margin. */
export async function around(
  page: Page,
  locators: Locator[],
  margin:
    | number
    | { top: number; right: number; bottom: number; left: number } = 12,
): Promise<Rect> {
  await locators[0]?.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await settle(page);
  const boxes = await Promise.all(
    locators.map(async (locator) => {
      const box = await locator.boundingBox();
      invariant(box, "Nothing to take: the element is hidden");
      return box;
    }),
  );
  const { top, right, bottom, left } =
    typeof margin === "number"
      ? { top: margin, right: margin, bottom: margin, left: margin }
      : margin;
  const x = Math.floor(Math.min(...boxes.map((box) => box.x)) - left);
  const y = Math.floor(Math.min(...boxes.map((box) => box.y)) - top);
  return {
    x,
    y,
    width: Math.ceil(
      Math.max(...boxes.map((box) => box.x + box.width)) + right - x,
    ),
    height: Math.ceil(
      Math.max(...boxes.map((box) => box.y + box.height)) + bottom - y,
    ),
  };
}

/** The card a heading titles. */
export function card(page: Page, title: string): Locator {
  return page
    .getByRole("heading", { name: title, exact: true })
    .first()
    .locator(
      "xpath=ancestor::*[contains(@class,'rounded') and contains(@class,'border')][1]",
    );
}

/** Takes the pointer and the focus off what was last pressed. */
export async function rest(page: Page): Promise<void> {
  await page.mouse.move(1, 1);
  await page.evaluate(() => {
    const { activeElement } = document;
    if (activeElement instanceof HTMLButtonElement) {
      activeElement.blur();
    }
  });
}

/** Leaves a dialog alone on its backdrop. */
export async function hideBehindDialog(page: Page): Promise<void> {
  await page.addStyleTag({ content: "#root { visibility: hidden }" });
}

/** Hides everything in the page but an element, for a menu that covers more. */
export async function isolate(page: Page, locator: Locator): Promise<void> {
  // First, as a role finds nothing in a hidden page.
  await locator.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.style.visibility = "visible";
    }
  });
  await hideBehindDialog(page);
}

/** Replaces what a page says, such as the host it is served from. */
export async function replaceTexts(
  page: Page,
  replacements: Record<string, string>,
): Promise<void> {
  await page.evaluate((replacements) => {
    const replace = (text: string) =>
      Object.entries(replacements).reduce(
        (text, [from, to]) => text.replaceAll(from, to),
        text,
      );
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const { currentNode } = walker;
      const text = currentNode.textContent ?? "";
      if (replace(text) !== text) {
        currentNode.textContent = replace(text);
      }
    }
    for (const input of document.querySelectorAll("input")) {
      input.value = replace(input.value);
    }
  }, replacements);
}
