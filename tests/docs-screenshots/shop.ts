import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "@playwright/test";

import type {
  File,
  ScreenshotDiffLayoutShift,
} from "../../apps/backend/src/database/models";
import { diffImages } from "../../apps/backend/src/screenshot-diff/diff/image";
import { ImageHandle, LocalFileHandle } from "../../apps/backend/src/storage";
import { invariant } from "../../packages/util/src/invariant";
import { addFile } from "./files";
import { getShopPage, PAGE_NAMES, type PageName } from "./shop-pages";

/** A page of the shop before and after the branch changes it. */
export type DrawnPage = {
  viewport: { width: number; height: number };
  base: File;
  head: File;
  /** Null for a page the branch leaves alone. */
  change: {
    score: number;
    mask: File;
    fingerprint: string;
    layoutShift: ScreenshotDiffLayoutShift | null;
    alignedMask: File | null;
  } | null;
};

/** Takes every page of the shop, and diffs them as Argos does. */
export async function drawShop(
  browser: Browser,
): Promise<Map<PageName, DrawnPage>> {
  const directory = await mkdtemp(join(tmpdir(), "argos-docs-"));
  const shop = new Map<PageName, DrawnPage>();
  for (const name of PAGE_NAMES) {
    const { width, height, html } = getShopPage(name);
    const slug = name.replace(".png", "").replaceAll("/", "-");
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const draw = async (side: "base" | "head") => {
      await page.setContent(html(side === "head"));
      const key = `docs-${slug}-${side}.png`;
      const path = join(directory, key);
      await page.screenshot({ path, fullPage: true });
      const image = new ImageHandle({
        fileHandle: new LocalFileHandle({ filepath: path }),
      });
      const file = await addFile({
        type: "screenshot",
        key,
        path,
        contentType: "image/png",
        ...(await image.getDimensions()),
      });
      return { image, file };
    };
    const base = await draw("base");
    const head = await draw("head");
    await context.close();
    shop.set(name, {
      viewport: { width, height },
      base: base.file,
      head: head.file,
      change: await diffPage(slug, base.image, head.image),
    });
  }
  return shop;
}

async function diffPage(
  slug: string,
  base: ImageHandle,
  head: ImageHandle,
): Promise<DrawnPage["change"]> {
  const result = await diffImages(base, head, undefined, { alignment: true });
  if (result.score === 0) {
    return null;
  }
  const { file, layoutShift, alignment } = result;
  invariant(file, "A difference comes with its mask");
  const addMask = (
    key: string,
    mask: { path: string; width: number; height: number },
  ) =>
    addFile({
      type: "screenshotDiff",
      key,
      path: mask.path,
      contentType: "image/png",
      width: mask.width,
      height: mask.height,
    });
  return {
    score: result.score,
    mask: await addMask(`docs-${slug}-diff.png`, file),
    fingerprint: file.fingerprint,
    layoutShift: layoutShift
      ? {
          ...layoutShift,
          ...(alignment
            ? {
                alignment: {
                  height: alignment.height,
                  base: alignment.base,
                  head: alignment.head,
                },
              }
            : {}),
        }
      : null,
    alignedMask: alignment
      ? await addMask(`docs-${slug}-aligned.png`, alignment.file)
      : null,
  };
}
