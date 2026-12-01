import { GetObjectCommand, NoSuchKey } from "@aws-sdk/client-s3";
import type { LambdaFunctionURLEvent } from "aws-lambda";

import {
  getS3Client,
  IMMUTABLE,
  internalError,
  readBuckets,
  resolveSource,
  SHORT,
  text,
} from "./files-origin.ts";
import {
  CONTENT_TYPE_BY_FORMAT,
  encodeImage,
  parseTransformHeader,
  planImage,
  readSourceImage,
} from "./files-transform.ts";

const buckets = readBuckets(process.env["FILES_BUCKETS"]);

type Answer = {
  statusCode: number;
  headers: Record<string, string>;
  body: Uint8Array | string;
};

/**
 * Resizes and converts screenshots for the files CDN, behind CloudFront only
 * (the function URL takes nothing but CloudFront's signed requests).
 *
 * Streamed, not buffered: a buffered answer is capped at 6 MB once base64
 * encoded, which a full-page screenshot converted to WebP can exceed.
 */
export const handler = awslambda.streamifyResponse(
  async (event: LambdaFunctionURLEvent, responseStream) => {
    const answer = await respond(event).catch(internalError);
    const stream = awslambda.HttpResponseStream.from(responseStream, {
      statusCode: answer.statusCode,
      headers: answer.headers,
    });
    // The runtime sends the status and headers from inside `write()`, which
    // `end(chunk)` bypasses: without a `write()`, even an empty one, the
    // function URL gets no status and answers 502.
    stream.write(
      event.requestContext.http.method === "HEAD" ? "" : answer.body,
    );
    stream.end();
  },
);

async function respond(event: LambdaFunctionURLEvent): Promise<Answer> {
  const source = resolveSource(buckets, event.rawPath);
  const transform = parseTransformHeader(event.headers["x-argos-transform"]);
  if (!source || !transform) {
    return text(400, "Invalid request", SHORT);
  }

  const input = await readObject(source);
  if (!input) {
    return text(404, "Not found", SHORT);
  }

  const sourceImage = await readSourceImage(input.body);
  if (!sourceImage) {
    return text(415, "Not an image", SHORT);
  }

  const plan = planImage(transform, sourceImage);
  if (plan.kind === "too-large") {
    return text(400, "Requested size too large", SHORT);
  }

  const original: Answer = {
    statusCode: 200,
    headers: {
      "content-type": input.contentType ?? "application/octet-stream",
      "cache-control": IMMUTABLE,
    },
    body: input.body,
  };
  if (plan.kind === "original") {
    return original;
  }

  const output = await encodeImage(input.body, plan);
  if (plan.unlessLarger && output.length >= input.body.length) {
    return original;
  }
  return {
    statusCode: 200,
    headers: {
      "content-type": CONTENT_TYPE_BY_FORMAT[plan.format],
      "cache-control": IMMUTABLE,
    },
    body: output,
  };
}

async function readObject(source: {
  bucket: string;
  region: string;
  key: string;
}): Promise<{ body: Buffer; contentType: string | undefined } | null> {
  try {
    const object = await getS3Client(source.region).send(
      new GetObjectCommand({ Bucket: source.bucket, Key: source.key }),
    );
    if (!object.Body) {
      return null;
    }
    const bytes = await object.Body.transformToByteArray();
    return {
      // A view, not a copy: the source can be tens of megabytes.
      body: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      contentType: object.ContentType,
    };
  } catch (error) {
    if (error instanceof NoSuchKey) {
      return null;
    }
    throw error;
  }
}
