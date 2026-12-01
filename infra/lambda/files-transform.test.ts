import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  encodeImage,
  type ImagePlan,
  parseTransformHeader,
  planImage,
  readSourceImage,
  type Transform,
} from "./files-transform.ts";

describe("planImage", () => {
  it.each<{
    name: string;
    transform: Transform;
    source: string;
    expected: ImagePlan;
  }>([
    {
      name: "bare URL, no WebP: the original",
      transform: { webp: false },
      source: "png",
      expected: { kind: "original" },
    },
    {
      name: "bare URL, WebP accepted: a PNG becomes WebP at the default quality",
      transform: { webp: true },
      source: "png",
      expected: {
        kind: "encode",
        format: "webp",
        quality: 80,
        resize: null,
        pixels: 921600,
        unlessLarger: true,
      },
    },
    {
      name: "bare URL, WebP accepted: a WebP stays as uploaded",
      transform: { webp: true },
      source: "webp",
      expected: { kind: "original" },
    },
    {
      name: "bare URL, WebP accepted: an SVG stays as uploaded",
      transform: { webp: true },
      source: "svg",
      expected: { kind: "original" },
    },
    {
      name: "thumbnail box: fit inside, at device pixel ratio",
      transform: {
        webp: false,
        w: 32,
        h: 32,
        c: "at_max",
        dpr: 2,
        f: "avif",
        q: 90,
      },
      source: "png",
      expected: {
        kind: "encode",
        format: "avif",
        quality: 90,
        resize: {
          width: 64,
          height: 64,
          fit: "inside",
          position: "centre",
          withoutEnlargement: true,
        },
        pixels: 2304,
        unlessLarger: false,
      },
    },
    {
      name: "both sides without a crop mode: fill the box from the focus",
      transform: { webp: false, w: 52, h: 96, fo: "top", f: "webp" },
      source: "png",
      expected: {
        kind: "encode",
        format: "webp",
        quality: 80,
        resize: {
          width: 52,
          height: 96,
          fit: "cover",
          position: "top",
          withoutEnlargement: false,
        },
        pixels: 4992,
        unlessLarger: false,
      },
    },
    {
      name: "width only keeps the ratio, enlarging like ImageKit",
      transform: { webp: false, w: 1200 },
      source: "jpeg",
      expected: {
        kind: "encode",
        format: "jpeg",
        quality: 80,
        resize: {
          width: 1200,
          height: undefined,
          fit: "inside",
          position: "centre",
          withoutEnlargement: false,
        },
        pixels: 810000,
        unlessLarger: false,
      },
    },
    {
      name: "f-jpg",
      transform: { webp: true, f: "jpg" },
      source: "png",
      expected: {
        kind: "encode",
        format: "jpeg",
        quality: 80,
        resize: null,
        pixels: 921600,
        unlessLarger: false,
      },
    },
    {
      name: "AVIF read as HEIF is written as AVIF",
      transform: { webp: false, w: 10 },
      source: "heif",
      expected: {
        kind: "encode",
        format: "avif",
        quality: 80,
        resize: {
          width: 10,
          height: undefined,
          fit: "inside",
          position: "centre",
          withoutEnlargement: false,
        },
        pixels: 60,
        unlessLarger: false,
      },
    },
    {
      name: "enlarging past what any source may hold: refused",
      transform: { webp: false, w: 10000, dpr: 5, f: "png" },
      source: "png",
      expected: { kind: "too-large" },
    },
  ])("$name", ({ transform, source, expected }) => {
    expect(
      planImage(transform, { format: source, width: 1280, height: 720 }),
    ).toEqual(expected);
  });
});

describe("planImage on a full-page screenshot", () => {
  // Taller than WebP and AVIF allow.
  const TALL = { format: "png", width: 375, height: 24432 };

  it.each<{ name: string; transform: Transform; expected: unknown }>([
    {
      name: "bare URL, WebP accepted: the original",
      transform: { webp: true },
      expected: { kind: "original" },
    },
    {
      name: "f-avif without a resize: the original",
      transform: { webp: false, f: "avif", q: 90 },
      expected: { kind: "original" },
    },
    {
      name: "f-webp still too tall once resized: the original, like ImageKit",
      transform: { webp: false, w: 300, f: "webp" },
      expected: { kind: "original" },
    },
    {
      name: "a thumbnail box: AVIF",
      transform: {
        webp: false,
        w: 188,
        h: 120,
        c: "at_max",
        dpr: 2,
        f: "avif",
      },
      expected: expect.objectContaining({ format: "avif" }),
    },
    {
      name: "a crop from the top: WebP",
      transform: { webp: false, w: 52, h: 96, fo: "top", f: "webp" },
      expected: expect.objectContaining({ format: "webp" }),
    },
  ])("$name", ({ transform, expected }) => {
    expect(planImage(transform, TALL)).toEqual(expected);
  });
});

describe("parseTransformHeader", () => {
  it.each([
    [undefined, null],
    ["", null],
    ["not json", null],
    ['{"w":32}', null],
    ['{"webp":true,"w":-1}', null],
    ['{"webp":true,"f":"tiff"}', null],
    [
      '{"webp":false,"w":32,"h":32,"c":"at_max"}',
      { webp: false, w: 32, h: 32, c: "at_max" },
    ],
  ])("%s", (value, expected) => {
    expect(parseTransformHeader(value)).toEqual(expected);
  });
});

function solid(
  width: number,
  height: number,
  background: { r: number; g: number; b: number; alpha: number },
) {
  return sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
}

async function pixel(input: Buffer, x: number, y: number) {
  const { data, info } = await sharp(input)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return Array.from(data.subarray(offset, offset + 3));
}

async function encode(transform: Transform, input: Buffer) {
  const source = await readSourceImage(input);
  if (!source) {
    throw new Error("expected an image");
  }
  const plan = planImage(transform, source);
  if (plan.kind !== "encode") {
    throw new Error("expected an encode plan");
  }
  return encodeImage(input, plan);
}

describe("encodeImage", () => {
  const RED = { r: 255, g: 0, b: 0, alpha: 1 };
  const BLUE = { r: 0, g: 0, b: 255, alpha: 1 };

  it("fits a tall screenshot inside the thumbnail box", async () => {
    const output = await encode(
      { webp: false, w: 32, h: 32, c: "at_max", dpr: 2, f: "png" },
      await solid(375, 1440, RED),
    );
    expect(await sharp(output).metadata()).toMatchObject({
      format: "png",
      width: 17,
      height: 64,
    });
  });

  it("crops to the box from the top", async () => {
    const input = await sharp({
      create: { width: 375, height: 1440, channels: 4, background: BLUE },
    })
      .composite([{ input: await solid(375, 720, RED), top: 0, left: 0 }])
      .png()
      .toBuffer();

    const output = await encode(
      { webp: false, w: 52, h: 96, fo: "top", f: "png" },
      input,
    );

    expect(await sharp(output).metadata()).toMatchObject({
      width: 52,
      height: 96,
    });
    expect(await pixel(output, 26, 95)).toEqual([255, 0, 0]);
  });

  it("never enlarges with at_max", async () => {
    const output = await encode(
      { webp: false, w: 2000, c: "at_max", f: "png" },
      await solid(375, 200, RED),
    );
    expect(await sharp(output).metadata()).toMatchObject({
      width: 375,
      height: 200,
    });
  });

  it("enlarges to the requested width otherwise, like ImageKit", async () => {
    const output = await encode(
      { webp: false, w: 750, f: "png" },
      await solid(375, 200, RED),
    );
    expect(await sharp(output).metadata()).toMatchObject({
      width: 750,
      height: 400,
    });
  });

  it("turns a diff mask's transparency black for JPEG", async () => {
    // The change detector reads any non-black pixel as a change.
    const mask = await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite([{ input: await solid(10, 10, RED), top: 0, left: 0 }])
      .png()
      .toBuffer();

    const output = await encode({ webp: false, f: "jpg" }, mask);

    expect(await sharp(output).metadata()).toMatchObject({ format: "jpeg" });
    expect(await pixel(output, 35, 35)).toEqual([0, 0, 0]);
    expect((await pixel(output, 2, 2))[0]).toBeGreaterThan(200);
  });

  it("keeps an animation's frames when converting to WebP", async () => {
    const frames = await Promise.all([solid(8, 8, RED), solid(8, 8, BLUE)]);
    const gif = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer();

    const output = await encode({ webp: true }, gif);

    expect(await sharp(output, { animated: true }).metadata()).toMatchObject({
      format: "webp",
      pages: 2,
    });
  });
});
