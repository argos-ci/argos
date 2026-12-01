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

/** The source image as sharp reads it, `format` in sharp's names. */
export type SourceImage = { format: string; width: number; height: number };

export type ImagePlan =
  | { kind: "original" }
  | {
      kind: "encode";
      format: OutputFormat;
      quality: number;
      resize: ResizeOptions | null;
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
  const resize: ResizeOptions | null =
    width === undefined && height === undefined
      ? null
      : {
          width,
          height,
          // ImageKit's default crop (`maintain_ratio`) fills the box; `at_max`
          // fits inside it.
          fit:
            width !== undefined &&
            height !== undefined &&
            transform.c !== "at_max"
              ? "cover"
              : "inside",
          position:
            transform.fo === undefined || transform.fo === "center"
              ? "centre"
              : transform.fo,
          withoutEnlargement: true,
        };

  const toWebp = transform.webp && WEBP_CONVERTIBLE.has(source.format);

  if (
    !resize &&
    transform.f === undefined &&
    transform.q === undefined &&
    !toWebp
  ) {
    return { kind: "original" };
  }

  const sourceFormat = toOutputFormat(source.format);
  const format =
    transform.f !== undefined
      ? toOutputFormat(transform.f)
      : toWebp
        ? "webp"
        : sourceFormat;
  const quality = transform.q ?? DEFAULT_QUALITY;

  if (format === "webp" || format === "avif") {
    const output = getOutputSize(resize, source);
    if (Math.max(output.width, output.height) > MAX_WEBP_AVIF_SIDE) {
      // Kept in the source's format: a <picture> source of another type
      // still renders it.
      return resize
        ? { kind: "encode", format: sourceFormat, quality, resize }
        : { kind: "original" };
    }
  }

  return { kind: "encode", format, quality, resize };
}

/** The size `resize` gives `source`, which it never enlarges. */
function getOutputSize(
  resize: ResizeOptions | null,
  source: SourceImage,
): { width: number; height: number } {
  if (!resize) {
    return source;
  }
  const { width, height, fit } = resize;
  if (fit === "cover" && width !== undefined && height !== undefined) {
    return {
      width: Math.min(width, source.width),
      height: Math.min(height, source.height),
    };
  }
  const scale = Math.min(
    1,
    width === undefined ? 1 : width / source.width,
    height === undefined ? 1 : height / source.height,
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
      // A diff mask's information is its alpha channel. White keeps the
      // coloured areas the change detector looks for. No mozjpeg: the masks
      // are read by code, and it costs 7 to 26 times the encode time.
      return image
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: plan.quality })
        .toBuffer();
    case "png":
      return image.png().toBuffer();
    case "webp":
      return image.webp({ quality: plan.quality }).toBuffer();
    case "avif":
      // Every thumbnail asks for AVIF first. Effort 2 encodes about five
      // times faster than the default 4, for files 5 to 15% larger.
      return image.avif({ quality: plan.quality, effort: 2 }).toBuffer();
    case "gif":
      return image.gif().toBuffer();
  }
}
