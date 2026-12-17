import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";

import { File } from "../../apps/backend/src/database/models";

/** Where the file of each storage key is on this machine. */
const paths = new Map<string, { path: string; contentType: string }>();

/** Records a local file as one Argos stores, for pages `serveFiles` was given. */
export async function addFile(args: {
  type: "screenshot" | "screenshotDiff";
  key: string;
  path: string;
  contentType: string;
  width?: number;
  height?: number;
}): Promise<File> {
  const { path, ...values } = args;
  paths.set(values.key, { path, contentType: values.contentType });
  return File.query().insertAndFetch(values);
}

/** Serves the files of `addFile` where the CDN and the bucket would. */
export async function serveFiles(page: Page): Promise<void> {
  await page.route(/files\.argos-ci\.com|amazonaws\.com/, async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = paths.get(
      decodeURIComponent(pathname.split("/").at(-1) ?? ""),
    );
    if (!file) {
      await route.abort();
      return;
    }
    await route.fulfill({
      body: await readFile(file.path),
      contentType: file.contentType,
      headers: {
        "access-control-allow-origin": "*",
        "cross-origin-resource-policy": "cross-origin",
      },
    });
  });
}
