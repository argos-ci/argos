import { spawn } from "node:child_process";
import {
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { LambdaFunctionURLResult } from "aws-lambda";
import { z } from "zod";

import {
  getS3Client,
  IMMUTABLE,
  internalError,
  readBuckets,
  resolveSource,
  SHORT,
  text,
} from "../files-origin.ts";
import {
  CONTENT_TYPE_BY_FORMAT,
  encodeImage,
  parseTransformHeader,
  planImage,
  readSourceImage,
} from "../files-transform.ts";

const buckets = readBuckets(process.env["FILES_BUCKETS"]);

/** ImageKit's video-thumbnail path, which published poster URLs carry. */
const POSTER_SUFFIX = "/ik-thumbnail.jpg";

/** The parts of a function URL event this handler reads. */
const EventSchema = z.object({
  rawPath: z.string(),
  headers: z.record(z.string(), z.string()),
});

/**
 * A video's poster frame for the files CDN: `<video>/ik-thumbnail.jpg`, with
 * `so` (seconds) picking the frame and the usual resize options.
 */
export async function handler(
  input: unknown,
): Promise<LambdaFunctionURLResult> {
  try {
    return await respond(EventSchema.parse(input));
  } catch (error) {
    return internalError(error);
  }
}

async function respond(
  event: z.infer<typeof EventSchema>,
): Promise<LambdaFunctionURLResult> {
  const source = event.rawPath.endsWith(POSTER_SUFFIX)
    ? resolveSource(buckets, event.rawPath.slice(0, -POSTER_SUFFIX.length))
    : null;
  const transform = parseTransformHeader(event.headers["x-argos-transform"]);
  if (!source || !transform) {
    return text(400, "Invalid request", SHORT);
  }

  const client = getS3Client(source.region);
  const object = { Bucket: source.bucket, Key: source.key };
  // ffmpeg reads the video by byte range, so a recording whose index sits at
  // the end of the file is not downloaded whole.
  const url = await getSignedUrl(client, new GetObjectCommand(object), {
    expiresIn: 300,
  });
  const seconds = transform.so ?? 0;
  const frame =
    (await extractFrame(url, seconds)) ??
    // A recording shorter than the offset still has a first frame.
    (seconds > 0 ? await extractFrame(url, 0) : null);

  if (!frame) {
    const exists = await client
      .send(new HeadObjectCommand(object))
      .then(() => true)
      .catch((error: unknown) => {
        if (error instanceof NotFound) {
          return false;
        }
        throw error;
      });
    return exists
      ? text(415, "No frame to extract", SHORT)
      : text(404, "Not found", SHORT);
  }

  const frameImage = await readSourceImage(frame);
  if (!frameImage) {
    throw new Error("ffmpeg returned a frame sharp cannot read");
  }
  const plan = planImage({ ...transform, f: "jpg", webp: false }, frameImage);
  if (plan.kind === "too-large") {
    return text(400, "Requested size too large", SHORT);
  }
  if (plan.kind !== "encode") {
    throw new Error("A poster is always encoded");
  }
  const output = await encodeImage(frame, plan);
  return {
    statusCode: 200,
    headers: {
      "content-type": CONTENT_TYPE_BY_FORMAT[plan.format],
      "cache-control": IMMUTABLE,
    },
    body: output.toString("base64"),
    isBase64Encoded: true,
  };
}

/** The frame at `seconds` as a PNG, or `null` when there is none. */
function extractFrame(url: string, seconds: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      String(seconds),
      "-i",
      url,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      // Decoded by sharp right away: compressing it is wasted work.
      "-compression_level",
      "0",
      "pipe:1",
    ]);
    const chunks: Buffer[] = [];
    let stderr = "";
    ffmpeg.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    ffmpeg.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      const output = Buffer.concat(chunks);
      if (output.length > 0) {
        resolve(output);
        return;
      }
      if (code !== 0) {
        console.error(`ffmpeg exited with ${code}: ${stderr}`);
      }
      resolve(null);
    });
  });
}
