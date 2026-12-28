import { copyFile, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { invariant } from "@argos/util/invariant";
import sharp from "sharp";
import { describe, expect, test } from "vitest";

import { LocalFileHandle } from "@/storage/FileHandle";
import { ImageHandle } from "@/storage/ImageHandle";
import { pngClaiming } from "@/storage/testing";

import { diffImages } from ".";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const tests = [
  ["alphaBackground", 0.5, false],
  ["alphaSmallGraph", 0.2, true],
  ["big-images", 0.5, true],
  ["border", 0.5, false],
  ["boxShadow", 0.5, false],
  ["fontAliasing", 0.5, false],
  ["imageCompression1", 0.5, false],
  ["imageCompression2", 0.5, false],
  ["imageCompression3", 0.5, false],
  ["imageCompression4", 0.5, false],
  ["imageCompression4", 0.5, false],
  ["imageCompression5", 0.5, false],
  ["imageCompression6", 0.5, false],
  ["imageCompression7", 0.5, false],
  ["simple", 0.5, true],
  ["tableAlpha", 0.5, true],
  ["minorChange1", 0.5, true],
  ["minorChange2", 0.5, true],
  ["minorChange3", 0, true],
  ["different-dimensions", 0, true],
];

test("reports images too large to hold in memory as changed, without decoding them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "diff-too-large-"));
  const write = async (name: string, width: number, height: number) => {
    const path = join(directory, name);
    await writeFile(path, pngClaiming(width, height));
    return new ImageHandle({
      fileHandle: new LocalFileHandle({ filepath: path }),
    });
  };
  const small = new ImageHandle({
    fileHandle: new LocalFileHandle({
      filepath: resolve(__dirname, "__fixtures__/simple/base.png"),
    }),
  });
  // Each under sharp's own 268 MP limit, together over the 1 GB a comparison
  // may take: decoding them would fail on the missing pixels, after
  // allocating them.
  const tall = await write("tall.png", 16_000, 16_000);
  const wide = await write("wide.png", 12_000, 12_000);
  const wider = await write("wider.png", 12_000, 12_000);
  // Over sharp's limit, which must not refuse the header read itself.
  const huge = await write("huge.png", 1_440, 200_000);

  expect(await diffImages(tall, small)).toEqual({ score: 1 });
  expect(await diffImages(small, tall)).toEqual({ score: 1 });
  expect(await diffImages(wide, wider)).toEqual({ score: 1 });
  expect(await diffImages(huge, small)).toEqual({ score: 1 });
  await rm(directory, { recursive: true, force: true });
});

/** An image on disk, its path relative to this directory or absolute. */
function imageAt(path: string) {
  return new ImageHandle({
    fileHandle: new LocalFileHandle({ filepath: resolve(__dirname, path) }),
  });
}

// On the reference branch, a test that glitches once changes twice: the glitch,
// then its revert. Both diffs sharing a fingerprint is what makes the glitch a
// recurring change, which regresses a resolved test (`test-resolution/`).
test.each(["simple", "tableAlpha", "different-dimensions"])(
  "gives a change and its revert the same fingerprint (%s)",
  async (name) => {
    const base = imageAt(`__fixtures__/${name}/base.png`);
    const compare = imageAt(`__fixtures__/${name}/compare.png`);
    const change = await diffImages(base, compare);
    const revert = await diffImages(compare, base);
    invariant(change.file && revert.file, "both diffs report a change");
    expect(revert.file.fingerprint).toBe(change.file.fingerprint);
  },
);

describe("layout shift", () => {
  test("reports content that moved below an inserted band", async () => {
    const directory = await mkdtemp(join(tmpdir(), "diff-layout-shift-"));
    const basePath = resolve(__dirname, "__fixtures__/simple/base.png");
    const { width, height } = await sharp(basePath).metadata();
    // The base page with a 40 px band pushed in at y = 300: everything below
    // it moves down, and only the band itself is new.
    const headPath = join(directory, "head.png");
    await sharp({
      create: {
        width,
        height: height + 40,
        channels: 4,
        background: "#4f46e5",
      },
    })
      .composite([
        {
          input: await sharp(basePath)
            .extract({ left: 0, top: 0, width, height: 300 })
            .toBuffer(),
          top: 0,
          left: 0,
        },
        {
          input: await sharp(basePath)
            .extract({ left: 0, top: 300, width, height: height - 300 })
            .toBuffer(),
          top: 340,
          left: 0,
        },
      ])
      .png()
      .toFile(headPath);

    const result = await diffImages(imageAt(basePath), imageAt(headPath));
    // The screenshots are lined up only where the result is shown.
    expect(result.alignment).toBeUndefined();
    const aligned = await diffImages(
      imageAt(basePath),
      imageAt(headPath),
      undefined,
      { alignment: true },
    );
    // The base is left blank for the band, and its mask is a file of its own.
    invariant(aligned.alignment, "the screenshots are lined up");
    expect(aligned.alignment).toMatchObject({
      height: height + 40,
      base: [
        { sourceY: 0, y: 0, height: 300 },
        { sourceY: 300, y: 340, height: height - 300 },
      ],
      head: [{ sourceY: 0, y: 0, height: height + 40 }],
      file: { width, height: height + 40, contentType: "image/png" },
    });
    expect(aligned.alignment.file.sha256).not.toBe(aligned.file?.sha256);
    const mask = await sharp(aligned.alignment.file.path).metadata();
    expect(mask.height).toBe(height + 40);
    await rm(aligned.alignment.file.path);
    await rm(directory, { recursive: true, force: true });

    invariant(result.layoutShift, "a layout shift is reported");
    expect(result.layoutShift.shiftedPixels).toBeGreaterThan(0);
    expect(result.layoutShift.segments).toContainEqual(
      expect.objectContaining({ baseY: 300, headY: 340 }),
    );
    expect(result.layoutShift.inserted).toContainEqual(
      expect.objectContaining({ y: 300, height: 40 }),
    );
  });

  test("leaves out rows that only match elsewhere by coincidence", async () => {
    // The rows of this table changed colour, and look like one another:
    // nothing moved, so no shift is reported.
    const result = await diffImages(
      imageAt("__fixtures__/tableAlpha/base.png"),
      imageAt("__fixtures__/tableAlpha/compare.png"),
    );
    expect(result.score).toBeGreaterThan(0);
    expect(result.layoutShift).toBeUndefined();
  });
});

test("tells which words of a text changed, when asked", async () => {
  const base = imageAt("__fixtures__/words/base.png");
  const compare = imageAt("__fixtures__/words/compare.png");
  expect((await diffImages(base, compare)).wordChanges).toBeUndefined();

  // "outlined apart from what changed," became "lined up side by side,": the
  // rest of the paragraph only moved.
  const result = await diffImages(base, compare, undefined, {
    alignment: true,
    words: true,
  });
  expect(result.wordChanges).toEqual([
    {
      removed: [{ x: 141, y: 70, width: 211, height: 14 }],
      added: [{ x: 141, y: 70, width: 130, height: 14 }],
      cut: [],
      hidden: [expect.anything(), expect.anything()],
    },
  ]);
});

describe("#diffImages", () => {
  test.each(tests)("diffImages %s", async (name, threshold, hasDiff) => {
    const dir = resolve(__dirname, `__fixtures__/${name}`);
    const baseImage = new ImageHandle({
      fileHandle: new LocalFileHandle({
        filepath: resolve(dir, "base.png"),
      }),
    });
    const compareImage = new ImageHandle({
      fileHandle: new LocalFileHandle({
        filepath: resolve(dir, "compare.png"),
      }),
    });

    const result = await diffImages(baseImage, compareImage, {
      threshold: Number(threshold),
    });

    const diffPath = resolve(dir, "diff_tmp.png");
    await unlink(diffPath).catch(() => {});

    if (result?.file) {
      await copyFile(result.file.path, diffPath);
    }

    expect(result.score > 0).toBe(hasDiff);
  });
});

// Every project without settings compared with `threshold: 0.5` until presets
// existed: `standard` has to give them the same verdicts and masks, so their
// ignored changes keep matching.
describe("the standard preset", () => {
  const fixtures = [...new Set(tests.map(([name]) => String(name)))];
  test.each(fixtures)(
    "compares %s as the default threshold did",
    async (name) => {
      const dir = resolve(__dirname, `__fixtures__/${name}`);
      const image = (file: string) =>
        new ImageHandle({
          fileHandle: new LocalFileHandle({ filepath: resolve(dir, file) }),
        });
      const [preset, threshold] = await Promise.all([
        diffImages(image("base.png"), image("compare.png"), {
          config: "standard",
        }),
        diffImages(image("base.png"), image("compare.png"), {
          threshold: 0.5,
        }),
      ]);
      expect(preset.score).toBe(threshold.score);
      expect(preset.file?.fingerprint).toBe(threshold.file?.fingerprint);
      expect(preset.file?.sha256).toBe(threshold.file?.sha256);
    },
  );
});
