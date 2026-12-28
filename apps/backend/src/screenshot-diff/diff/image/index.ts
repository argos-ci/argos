import { unlink } from "node:fs/promises";
import { diff, type Shift, type WordChange } from "@argos-ci/iris";
import { DEFAULT_DIFF_PRESET } from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";

import logger from "@/logger";
import { tmpName, type Dimensions, type ImageHandle } from "@/storage";
import { createMemoryBudget } from "@/util/memory-budget";

import { getIrisDiffOptions, type DiffSettings } from "../config";
import type { DiffResult } from "../types";

/**
 * Most blocks and areas a shift may draw to be kept. Content that moved reads
 * as a few blocks; a report past this comes from a scattered diff, and would
 * be stored and sent with every build for nothing but noise.
 */
const MAX_LAYOUT_SHIFT_PARTS = 100;

/**
 * Most areas the words of a diff may take to be kept. Past this, the page was
 * rewritten: marking each of its words says no more than the mask does.
 */
const MAX_WORD_PARTS = 500;

/**
 * Most memory one comparison may take.
 */
const MAX_COMPARISON_BYTES = 1024 ** 3;

/**
 * Memory the comparisons running at once in a worker take together. The worker
 * has 3 GB and runs several diffs at a time: two comparisons at the cap fit
 * next to Node's own heap, so a comparison that would go past them waits for
 * another to finish.
 */
const comparisonMemory = createMemoryBudget(2 * MAX_COMPARISON_BYTES);

/**
 * What a comparison holds: both decoded images, four bytes a pixel, and a
 * quarter of a byte per pixel of the canvas that holds them.
 */
function comparisonBytes(base: Dimensions, head: Dimensions): number {
  const canvas =
    Math.max(base.width, head.width) * Math.max(base.height, head.height);
  return 4 * (base.width * base.height + head.width * head.height) + canvas / 4;
}

/**
 * Compute the difference between two images.
 *
 * Both images are compared on the canvas that holds them, at two
 * sensitivities in one pass: a tolerant one that ignores rendering noise, and
 * a colour-sensitive one that only reports when a faint change covers a large
 * part of the image.
 *
 * Scores are exact. iris rounds them to a hundredth of a percent by default,
 * as the `odiff` command line printed them, which reported any change under
 * 0.005% of the image as none: about 100 pixels of a 1080p screenshot, past
 * the 20 pixel floor.
 */
export async function diffImages(
  base: ImageHandle,
  head: ImageHandle,
  settings: DiffSettings = { config: DEFAULT_DIFF_PRESET },
  options: {
    /**
     * Line up the two images of a layout shift: iris scans the rows that
     * moved a second time and writes a second mask, so only where it is
     * shown.
     */
    alignment?: boolean;
    /** Tell which words changed in the texts of the diff. */
    words?: boolean;
  } = {},
): Promise<DiffResult> {
  return Sentry.startSpan(
    {
      name: "diffImages",
      attributes:
        "threshold" in settings
          ? { "argos.diff.threshold": settings.threshold }
          : {
              "argos.diff.preset":
                typeof settings.config === "string"
                  ? settings.config
                  : "custom",
            },
    },
    async (span) => {
      const [baseSize, headSize] = await Promise.all([
        base.getDimensions(),
        head.getDimensions(),
      ]);
      const bytes = comparisonBytes(baseSize, headSize);
      if (bytes > MAX_COMPARISON_BYTES) {
        // Refused from the headers, before a pixel is decoded: an image this
        // large would take the worker down with every job it holds. Reported
        // as a change without a mask, as a text snapshot is.
        logger.warn({ baseSize, headSize, bytes }, "Images too large to diff");
        span.setAttribute("argos.diff.too_large", true);
        return { score: 1 };
      }

      const { alignment = false, words = false } = options;
      const [basePath, headPath, output, alignedOutput] = await Promise.all([
        base.getFilepath(),
        head.getFilepath(),
        tmpName({ postfix: ".png" }),
        alignment ? tmpName({ postfix: ".png" }) : undefined,
      ]);
      const result = await comparisonMemory.run(bytes, () =>
        diff(basePath, headPath, {
          ...getIrisDiffOptions(settings),
          output,
          exactScore: true,
          // Asking for the aligned mask asks for the alignment.
          ...(alignedOutput ? { alignedOutput } : {}),
          words,
        }),
      );
      span.setAttributes({
        "argos.diff.score": result.score,
        "argos.diff.shifted_pixels": result.shift?.shiftedPixels ?? 0,
        "argos.diff.width": result.width,
        "argos.diff.height": result.height,
        "argos.diff.antialiased_pixels": result.antialiasedPixels,
        ...(result.tier !== undefined
          ? { "argos.diff.tier": result.tier }
          : {}),
      });
      if (result.score === 0) {
        return { score: 0 };
      }

      invariant(
        result.mask && result.fingerprint,
        "a difference comes with its mask",
      );
      const file = {
        path: output,
        contentType: "image/png",
        width: result.width,
        height: result.height,
        sha256: result.mask.sha256,
        fingerprint: result.fingerprint,
      };
      const wordChanges = result.words && getKeptWordChanges(result.words);
      const shift =
        result.shift && checkIsLayoutShift(result.shift) ? result.shift : null;
      if (!shift) {
        if (result.shift?.alignment && alignedOutput) {
          // Written by iris, and nothing will show it.
          await unlink(alignedOutput);
          // Placed on the mask that was just dropped.
          return { score: result.score, file };
        }
        return { score: result.score, file, wordChanges };
      }
      const { alignment: aligned, ...layoutShift } = shift;
      return {
        score: result.score,
        file,
        layoutShift,
        wordChanges,
        alignment:
          aligned && alignedOutput
            ? {
                height: aligned.height,
                base: aligned.base,
                head: aligned.head,
                file: {
                  path: alignedOutput,
                  contentType: "image/png",
                  width: result.width,
                  height: aligned.height,
                  sha256: aligned.mask.sha256,
                },
              }
            : undefined,
      };
    },
  );
}

/**
 * Whether movement explains part of the mask, in few enough parts to draw. A
 * report that explains no pixel of it would only outline content that
 * changed.
 */
function checkIsLayoutShift(shift: Shift): boolean {
  const parts = shift.segments.length + shift.hidden.length;
  return shift.shiftedPixels > 0 && parts <= MAX_LAYOUT_SHIFT_PARTS;
}

/** The words to mark in a diff, when it has some and they are few enough. */
function getKeptWordChanges(changes: WordChange[]): WordChange[] | undefined {
  const parts = changes.reduce(
    (sum, { hidden, removed, added, cut }) =>
      sum + hidden.length + removed.length + added.length + cut.length,
    0,
  );
  return parts > 0 && parts <= MAX_WORD_PARTS ? changes : undefined;
}
