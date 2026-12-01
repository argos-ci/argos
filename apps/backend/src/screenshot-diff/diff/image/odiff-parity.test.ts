import { readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diff, fingerprintDiff } from "@argos-ci/iris";
import { invariant } from "@argos/util/invariant";
import sharp from "sharp";
import { describe, expect, test } from "vitest";

import { tmpName } from "@/storage";
import { hashFileSha256 } from "@/util/hash";

const here = fileURLToPath(new URL(".", import.meta.url));

type Recorded = {
  base: string;
  head: string;
  threshold: number;
  score: number;
  fingerprint: string | null;
  width: number | null;
  height: number | null;
};

/**
 * What the odiff pipeline returned — sharp padding, two odiff 4.5.0 runs and
 * `@argos-ci/mask-fingerprint` — recorded on b48cfe2d3 for every fixture
 * pair, as PNG and re-encoded as JPEG and WebP, at several sensitivities.
 * Ignore rules are keyed on these fingerprints, so the engine has to keep
 * returning them exactly.
 *
 * The engine is checked with scores rounded as odiff printed them, while
 * `diffImages` asks for exact ones: that moves a verdict only when the score
 * is within that rounding of a tier's floor, and a tier's mask stays the same.
 *
 * Left out on purpose: pairs where one image is smaller in both directions,
 * which sharp scaled up before comparing, and pairs over 80 megapixels,
 * which the old pipeline cropped.
 */
const recorded: Recorded[] = JSON.parse(
  await readFile(resolve(here, "__fixtures__/odiff-results.json"), "utf8"),
);

describe("iris, against the odiff pipeline it replaced", () => {
  test.each(recorded.map((entry) => [entry.base, entry.threshold, entry]))(
    "%s at sensitivity %s",
    async (_name, threshold, expected) => {
      const result = await diff(
        resolve(here, expected.base),
        resolve(here, expected.head),
        {
          threshold,
          exactScore: false,
          output: await tmpName({ postfix: ".png" }),
        },
      );
      expect({
        score: result.score,
        fingerprint: result.fingerprint ?? null,
        width: result.mask ? result.width : null,
        height: result.mask ? result.height : null,
      }).toEqual({
        score: expected.score,
        fingerprint: expected.fingerprint,
        width: expected.width,
        height: expected.height,
      });

      if (result.mask) {
        // The diff is stored under `sha256` and grouped by `fingerprint`
        // without reading the file again: both must describe what was
        // written.
        const { path, sha256 } = result.mask;
        invariant(path, "the mask is written to `output`");
        expect(await hashFileSha256(path)).toBe(sha256);
        expect(await fingerprintDiff(path)).toBe(result.fingerprint);
        expect(await sharp(path).metadata()).toMatchObject({
          width: result.width,
          height: result.height,
          format: "png",
        });
        await unlink(path);
      }
    },
  );
});
