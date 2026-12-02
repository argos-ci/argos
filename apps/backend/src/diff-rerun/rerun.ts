import { unlink } from "node:fs/promises";
import type { DiffConfig } from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import type { S3Client } from "@aws-sdk/client-s3";

import {
  DiffRerun,
  ScreenshotDiff,
  type DiffRerunSnapshot,
  type Screenshot,
} from "@/database/models";
import logger from "@/logger";
import { diffImages } from "@/screenshot-diff/diff/image";
import { checkIsMissingObjectError, S3FileHandle } from "@/storage";

/** Most screenshots one rerun compares again. */
export const MAX_DIFF_RERUN_SCREENSHOTS = 100;

/**
 * Most memory one comparison of a rerun may take. A quarter of what a build's
 * comparison gets: the worker sizes its memory for a screenshot diff and a
 * media diff at once, and a rerun runs next to both.
 */
const MAX_RERUN_COMPARISON_BYTES = 256 * 1024 ** 2;

type DiffContext = {
  s3: S3Client;
  bucket: string;
};

function getContentType(screenshot: Screenshot): string {
  return screenshot.file?.contentType ?? "image/png";
}

/**
 * The screenshots other settings could report differently: images whose file
 * differs from their baseline. Identical files, added and removed screenshots
 * and text snapshots come out the same whatever the settings.
 */
function queryComparedAgain(buildId: string) {
  return ScreenshotDiff.query()
    .where("screenshot_diffs.buildId", buildId)
    .whereNotNull("screenshot_diffs.score")
    .whereNotNull("screenshot_diffs.baseScreenshotId")
    .whereNotNull("screenshot_diffs.compareScreenshotId")
    .leftJoinRelated("[baseScreenshot.file, compareScreenshot.file]")
    .whereColumn("baseScreenshot.s3Id", "<>", "compareScreenshot.s3Id")
    .whereRaw(
      `coalesce(??, 'image/png') like 'image/%' and coalesce(??, 'image/png') like 'image/%'`,
      ["baseScreenshot:file.contentType", "compareScreenshot:file.contentType"],
    );
}

/**
 * Pick what a rerun compares, up to its limit: the changes first, as the
 * question is usually which of them go away, then by name.
 */
async function selectScreenshotDiffs(buildId: string) {
  const [total, screenshotDiffs] = await Promise.all([
    queryComparedAgain(buildId).resultSize(),
    queryComparedAgain(buildId)
      .select("screenshot_diffs.*")
      .orderByRaw(`"screenshot_diffs"."score" > 0 desc`)
      .orderBy("compareScreenshot.name")
      .orderBy("screenshot_diffs.id")
      .limit(MAX_DIFF_RERUN_SCREENSHOTS)
      .withGraphFetched("[baseScreenshot.file, compareScreenshot.file]"),
  ]);
  return { total, screenshotDiffs };
}

async function discard(path: string | null) {
  if (!path) {
    return;
  }
  try {
    await unlink(path);
  } catch (error) {
    logger.warn({ error }, "Failed to remove a diff rerun temporary file");
  }
}

async function discardHandle(handle: S3FileHandle) {
  try {
    await handle.unlink();
  } catch (error) {
    logger.warn({ error }, "Failed to remove a diff rerun temporary file");
  }
}

async function compareAgain(
  screenshotDiff: ScreenshotDiff,
  config: DiffConfig,
  context: DiffContext,
): Promise<DiffRerunSnapshot> {
  const { baseScreenshot, compareScreenshot } = screenshotDiff;
  invariant(
    baseScreenshot && compareScreenshot,
    "a rerun only compares screenshots that have a baseline",
  );
  const snapshot = {
    screenshotDiffId: screenshotDiff.id,
    name: compareScreenshot.name,
    changedBefore: (screenshotDiff.score ?? 0) > 0,
  };
  const base = new S3FileHandle({
    ...context,
    key: baseScreenshot.s3Id,
    contentType: getContentType(baseScreenshot),
  });
  const head = new S3FileHandle({
    ...context,
    key: compareScreenshot.s3Id,
    contentType: getContentType(compareScreenshot),
  });
  const baseImage = base.getImageHandle();
  const headImage = head.getImageHandle();
  invariant(baseImage && headImage, "a rerun only compares images");

  let maskPath: string | null = null;
  try {
    const result = await diffImages(
      baseImage,
      headImage,
      { config },
      { maxBytes: MAX_RERUN_COMPARISON_BYTES },
    );
    maskPath = result.file?.path ?? null;
    if (result.tooLarge) {
      return {
        ...snapshot,
        outcome: "too-large",
        score: null,
        detectors: null,
      };
    }
    return {
      ...snapshot,
      outcome: "compared",
      score: result.score,
      detectors: result.detectors ?? null,
    };
  } catch (error) {
    // Storage drops a screenshot's file once it outlives its retention: the
    // build still lists it, but there is nothing left to compare.
    if (checkIsMissingObjectError(error)) {
      return {
        ...snapshot,
        outcome: "unavailable",
        score: null,
        detectors: null,
      };
    }
    throw error;
  } finally {
    await Promise.all([
      discard(maskPath),
      discardHandle(base),
      discardHandle(head),
    ]);
  }
}

/**
 * Compare a build's screenshots again with the rerun's settings and store what
 * each would report. The build, its diffs and its files stay untouched.
 */
export async function runDiffRerun(
  rerun: DiffRerun,
  context: DiffContext,
): Promise<void> {
  const { total, screenshotDiffs } = await selectScreenshotDiffs(rerun.buildId);
  const snapshots: DiffRerunSnapshot[] = [];
  // One at a time, for the memory budget above.
  for (const screenshotDiff of screenshotDiffs) {
    snapshots.push(
      await compareAgain(screenshotDiff, rerun.diffConfig, context),
    );
  }
  await DiffRerun.query()
    .findById(rerun.id)
    .patch({
      result: { total, skipped: total - snapshots.length, snapshots },
    });
}
