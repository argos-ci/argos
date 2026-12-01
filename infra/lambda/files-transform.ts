import sharp, { type ResizeOptions } from "sharp";
import { z } from "zod";

// Each request reads a different image, so libvips' cache never hits and only
// holds memory across warm invocations.
sharp.cache(false);

/**
 * What the viewer-request function forwards in `x-argos-transform`: the
 * request's ImageKit transformations, parsed and checked, plus whether the
 * viewer takes WebP.
 */
const TransformSchema = z.object({
  webp: z.boolean(),
  w: z.number().int().positive().optional(),
  h: z.number().int().positive().optional(),
  c: z.enum(["at_max", "maintain_ratio"]).optional(),
  fo: z.enum(["top", "bottom", "left", "right", "center"]).optional(),
  dpr: z.number().positive().optional(),
  so: z.number().nonnegative().optional(),
  f: z.enum(["avif", "webp", "png", "jpg"]).optional(),
  q: z.number().int().min(1).max(100).optional(),
});

export type Transform = z.infer<typeof TransformSchema>;

export function parseTransformHeader(
  value: string | undefined,
): Transform | null {
  try {
    const result = TransformSchema.safeParse(JSON.parse(value ?? ""));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

type OutputFormat = "jpeg" | "png" | "webp" | "avif" | "gif";

export const CONTENT_TYPE_BY_FORMAT: Record<OutputFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  gif: "image/gif",
};

/** Same bound as the backend's `CDN_PIXELS_LIMIT`: larger images never come here. */
const MAX_INPUT_PIXELS = 100_000_000;

/** ImageKit's default quality for this account (Settings, Optimization). */
const DEFAULT_QUALITY = 80;

/** The formats ImageKit's automatic conversion turns into WebP. */
const WEBP_CONVERTIBLE = new Set(["jpeg", "png", "gif"]);

/** libwebp and libavif refuse a longer side, which full-page screenshots have. */
const MAX_WEBP_AVIF_SIDE = 16383;

/** Up to this size (thumbnails), AVIF is encoded at full effort. */
const AVIF_FULL_EFFORT_PIXELS = 1_000_000;

/** The source image as sharp reads it, `format` in sharp's names. */
export type SourceImage = { format: string; width: number; height: number };

export type ImagePlan =
  | { kind: "original" }
  /** Enlarging would exceed what any source may hold: refused, as ImageKit does. */
  | { kind: "too-large" }
  | {
      kind: "encode";
      format: OutputFormat;
      quality: number;
      resize: ResizeOptions | null;
      /** Pixels in the output, which sets how hard AVIF works. */
      pixels: number;
      /**
       * A format conversion only. Like ImageKit's automatic conversion, it is
       * served only when smaller than the original.
       */
      unlessLarger: boolean;
    };

/** What to do with `source` to answer `transform` the way ImageKit does. */
export function planImage(
  transform: Transform,
  source: SourceImage,
): ImagePlan {
  const dpr = transform.dpr ?? 1;
  const width =
    transform.w === undefined ? undefined : Math.round(transform.w * dpr);
  const height =
    transform.h === undefined ? undefined : Math.round(transform.h * dpr);
  const atMax = transform.c === "at_max";
  const resize: ResizeOptions | null =
    width === undefined && height === undefined
      ? null
      : {
          width,
          height,
          // ImageKit's default crop (`maintain_ratio`) fills the box, enlarging
          // when it must; `at_max` fits inside it and never enlarges.
          fit:
            width !== undefined && height !== undefined && !atMax
              ? "cover"
              : "inside",
          position:
            transform.fo === undefined || transform.fo === "center"
              ? "centre"
              : transform.fo,
          withoutEnlargement: atMax,
        };

  const toWebp = transform.webp && WEBP_CONVERTIBLE.has(source.format);
  const conversionOnly =
    !resize && transform.f === undefined && transform.q === undefined;

  if (conversionOnly && !toWebp) {
    return { kind: "original" };
  }

  const output = getOutputSize(resize, source);
  if (output.width * output.height > MAX_INPUT_PIXELS) {
    return { kind: "too-large" };
  }

  const sourceFormat = toOutputFormat(source.format);
  const format =
    transform.f !== undefined
      ? toOutputFormat(transform.f)
      : toWebp
        ? "webp"
        : sourceFormat;
  const quality = transform.q ?? DEFAULT_QUALITY;

  if (
    (format === "webp" || format === "avif") &&
    Math.max(output.width, output.height) > MAX_WEBP_AVIF_SIDE
  ) {
    // ImageKit then serves the original, whatever the resize. A <picture>
    // source of another type still renders it.
    return { kind: "original" };
  }

  return {
    kind: "encode",
    format,
    quality,
    resize,
    pixels: output.width * output.height,
    unlessLarger: conversionOnly,
  };
}

/** The size `resize` gives `source`. */
function getOutputSize(
  resize: ResizeOptions | null,
  source: SourceImage,
): { width: number; height: number } {
  if (!resize) {
    return source;
  }
  const { width, height, fit, withoutEnlargement } = resize;
  if (fit === "cover" && width !== undefined && height !== undefined) {
    return withoutEnlargement
      ? {
          width: Math.min(width, source.width),
          height: Math.min(height, source.height),
        }
      : { width, height };
  }
  const scale = Math.min(
    withoutEnlargement ? 1 : Infinity,
    width === undefined ? Infinity : width / source.width,
    height === undefined ? Infinity : height / source.height,
  );
  return {
    width: Math.round(source.width * scale),
    height: Math.round(source.height * scale),
  };
}

function toOutputFormat(format: string): OutputFormat {
  switch (format) {
    case "jpg":
    case "jpeg":
      return "jpeg";
    case "png":
    case "webp":
    case "avif":
    case "gif":
      return format;
    // sharp reads AVIF as HEIF.
    case "heif":
      return "avif";
    // SVG, TIFF and the rest are rasterized.
    default:
      return "png";
  }
}

/** `null` when `input` is not an image sharp reads. */
export function readSourceImage(input: Buffer): Promise<SourceImage | null> {
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .metadata()
    .then(({ format, width, height, pageHeight }) =>
      format && width && height
        ? // An animation's frames are stacked: one frame is what is served.
          { format, width, height: pageHeight ?? height }
        : null,
    )
    .catch(() => null);
}

export async function encodeImage(
  input: Buffer,
  plan: Extract<ImagePlan, { kind: "encode" }>,
): Promise<Buffer> {
  // Only WebP and GIF keep the frames of an animation; any other output takes
  // the first one.
  const animated = plan.format === "webp" || plan.format === "gif";
  const image = sharp(input, {
    animated,
    limitInputPixels: MAX_INPUT_PIXELS,
  }).rotate();
  if (plan.resize) {
    image.resize(plan.resize);
  }
  switch (plan.format) {
    case "jpeg":
      // Transparency turns black, as with ImageKit: the change detector
      // (frontend `color-detection/worker.ts`) reads any non-black pixel of a
      // diff mask as a change. No mozjpeg: masks are read by code, and it
      // costs 7 to 26 times the encode time.
      return image
        .flatten({ background: "#000000" })
        .jpeg({ quality: plan.quality })
        .toBuffer();
    case "png":
      return image.png().toBuffer();
    case "webp":
      return image.webp({ quality: plan.quality }).toBuffer();
    case "avif":
      // ImageKit's AVIF quality runs about 10 points above libavif's: its q-90
      // matches q80 here in bytes and pixels. Full effort costs about 25 ms on
      // a thumbnail, cached for a year and downloaded on every view, but
      // seconds on a full-size screenshot.
      return image
        .avif({
          quality: Math.max(1, plan.quality - 10),
          effort: plan.pixels <= AVIF_FULL_EFFORT_PIXELS ? 4 : 2,
        })
        .toBuffer();
    case "gif":
      return image.gif().toBuffer();
  }
}
