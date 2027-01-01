import type { Readable } from "node:stream";
import { invariant } from "@argos/util/invariant";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";

import { nullIfMissing } from "./checkIfExists";

export type GetParams = { s3: S3Client } & GetObjectCommand["input"];

/**
 * Get an object from S3.
 */
export async function get({ s3, ...other }: GetParams) {
  return s3.send(new GetObjectCommand(other));
}

/**
 * Read an S3 object into memory, or null when it is gone or larger than
 * `maxBytes`.
 */
export async function readObject({
  maxBytes,
  ...params
}: GetParams & { maxBytes: number }): Promise<Buffer | null> {
  const object = await nullIfMissing(get(params));
  if (!object) {
    return null;
  }
  const { Body, ContentLength } = object;
  invariant(Body && ContentLength !== undefined, "S3 object without a body");
  if (ContentLength > maxBytes) {
    // Unread, the body would keep its connection open.
    (Body as Readable).destroy();
    return null;
  }
  return Buffer.from(await Body.transformToByteArray());
}
