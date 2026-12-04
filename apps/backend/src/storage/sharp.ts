import * as Sentry from "@sentry/node";
import sharp from "sharp";

/**
 * Read the metadata of an image, from a path or its bytes.
 *
 * Only the header is read, so sharp's pixel limit guards nothing here: it
 * would only throw before a caller sees a size it refuses itself.
 */
export async function getImageMetadata(input: string | Buffer) {
  return Sentry.startSpan(
    {
      name: "sharp.metadata",
      op: "sharp.metadata",
      attributes:
        typeof input === "string" ? { "argos.image.path": input } : {},
    },
    () => sharp(input, { limitInputPixels: false }).metadata(),
  );
}
