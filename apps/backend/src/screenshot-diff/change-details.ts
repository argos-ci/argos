import { invariant } from "@argos/util/invariant";

import config from "@/config";
import { type File, type Screenshot, ScreenshotDiff } from "@/database/models";
import { getS3Client, readObject } from "@/storage";
import { createMemoryBudget } from "@/util/memory-budget";

import { getShownLayoutShift, type Rect } from "./layout-shift";
import { getMaskRegions } from "./mask-regions";
import { getTextDiff } from "./text-diff";

/** Past this many, moves read as noise. */
export const MAX_MOVES = 5;

/** Larger masks are left out: a 1280 px wide page of 50,000 px fits. */
const MAX_MASK_PIXELS = 64_000_000;

/** A mask is nearly all transparent: this is far past the ones seen. */
const MAX_MASK_FILE_BYTES = 20 * 1024 * 1024;

/** A decoded mask, one byte a pixel, and what decoding it takes. */
const MASK_BYTES_PER_PIXEL = 2;

const maskMemory = createMemoryBudget(
  2 * MAX_MASK_PIXELS * MASK_BYTES_PER_PIXEL,
);

const MAX_TEXT_FILE_BYTES = 256 * 1024;

/** Where and how a snapshot changed, for a reader that doesn't see the images. */
type ChangeDetails = {
  /** Absent without a mask: nothing to compare, or not an image. */
  regions?: Rect[];
  /** Where the content that moved is now, and by how much it moved. */
  moves?: (Rect & { dx: number; dy: number })[];
  textDiff?: string;
};

function readFile(key: string, maxBytes: number) {
  return readObject({
    s3: getS3Client(),
    Bucket: config.get("s3.screenshotsBucket"),
    Key: key,
    maxBytes,
  });
}

async function getRegions(
  mask: File | null | undefined,
  hidden: Rect[],
): Promise<Rect[] | null> {
  if (!mask?.isSizedImage()) {
    return null;
  }
  const pixels = mask.width * mask.height;
  if (pixels > MAX_MASK_PIXELS) {
    return null;
  }
  return maskMemory.run(pixels * MASK_BYTES_PER_PIXEL, async () => {
    const content = await readFile(mask.key, MAX_MASK_FILE_BYTES);
    return content ? getMaskRegions(content, hidden) : null;
  });
}

async function readText(screenshot: Screenshot): Promise<string | null> {
  const { file } = screenshot;
  if (!file || file.isImage()) {
    return null;
  }
  const content = await readFile(file.key, MAX_TEXT_FILE_BYTES);
  return content?.toString("utf8") ?? null;
}

async function getSnapshotTextDiff(
  diff: ScreenshotDiff,
): Promise<string | null> {
  if (!diff.baseScreenshot || !diff.compareScreenshot) {
    return null;
  }
  const [base, head] = await Promise.all([
    readText(diff.baseScreenshot),
    readText(diff.compareScreenshot),
  ]);
  return base !== null && head !== null ? getTextDiff(base, head) : null;
}

/**
 * The changed snapshots attached to the screenshots of `diffs`, by the name of
 * their screenshot. The ARIA snapshot of a page names what its pixels don't.
 */
async function getAttachedDiffsByParentName(
  buildId: string,
  diffs: ScreenshotDiff[],
): Promise<Map<string, ScreenshotDiff>> {
  const names = diffs.flatMap((diff) => diff.compareScreenshot?.name ?? []);
  if (names.length === 0) {
    return new Map();
  }
  const attachedDiffs = await ScreenshotDiff.query()
    .joinRelated("compareScreenshot")
    .withGraphFetched("[baseScreenshot.file, compareScreenshot.file]")
    .where("screenshot_diffs.buildId", buildId)
    .where("screenshot_diffs.score", ">", 0)
    .where("screenshot_diffs.ignored", false)
    .whereIn("compareScreenshot.parentName", names)
    .orderBy("screenshot_diffs.id");
  return new Map(
    attachedDiffs.map((diff) => {
      const parentName = diff.compareScreenshot?.parentName;
      invariant(parentName, "Attached snapshot without a parent name");
      return [parentName, diff] as const;
    }),
  );
}

/**
 * Where and how each of a build's diffs changed, by diff id. Expects their
 * screenshots, with their files, and their own file to be loaded.
 *
 * Read from the files when asked, rather than stored with each diff: agents ask
 * for a few of them, while every diff of every build would pay for it.
 */
export async function getChangesDetails(
  buildId: string,
  diffs: ScreenshotDiff[],
): Promise<Map<string, ChangeDetails>> {
  const attachedDiffs = await getAttachedDiffsByParentName(buildId, diffs);
  const entries = await Promise.all(
    diffs.map(async (diff) => {
      const shift = getShownLayoutShift(diff);
      const attachedDiff = diff.compareScreenshot
        ? attachedDiffs.get(diff.compareScreenshot.name)
        : null;
      const [regions, textDiff] = await Promise.all([
        getRegions(diff.file, shift?.hidden ?? []),
        getSnapshotTextDiff(attachedDiff ?? diff),
      ]);
      const moves = shift?.moves
        .map(({ x, headY, width, height, dx, dy }) => ({
          x,
          y: headY,
          width,
          height,
          dx,
          dy,
        }))
        .sort((a, b) => b.width * b.height - a.width * a.height)
        .slice(0, MAX_MOVES);
      const details: ChangeDetails = {
        ...(regions && { regions }),
        ...(moves && { moves }),
        ...(textDiff && { textDiff }),
      };
      return [diff.id, details] as const;
    }),
  );
  return new Map(entries);
}
