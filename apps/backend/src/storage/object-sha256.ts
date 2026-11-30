import { CopyObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import type { S3Client } from "@aws-sdk/client-s3";

import { nullIfMissing } from "./checkIfExists";
import { toS3ChecksumSha256 } from "./s3";

/**
 * An object in S3, with a client for its bucket's region: S3 answers a request
 * sent to another region with a redirect the SDK doesn't follow.
 */
export type S3Object = { s3: S3Client; Bucket: string; Key: string };

/** The SHA-256 S3 stored with an object, if the object is there and has one. */
export async function getObjectSha256(
  object: S3Object,
): Promise<string | null> {
  const { s3, Bucket, Key } = object;
  const head = await nullIfMissing(
    s3.send(
      new HeadObjectCommand({
        Bucket,
        Key,
        // Without this S3 omits stored checksums from HEAD responses.
        ChecksumMode: "ENABLED",
      }),
    ),
  );
  return head?.ChecksumSHA256 ?? null;
}

/**
 * Copy an object, having S3 compute and store its SHA-256. Sent to the
 * destination's region, wherever the source is.
 */
function copyObjectWithSha256(from: S3Object, to: S3Object) {
  return to.s3.send(
    new CopyObjectCommand({
      Bucket: to.Bucket,
      Key: to.Key,
      CopySource: `${from.Bucket}/${from.Key}`,
      ChecksumAlgorithm: "SHA256",
    }),
  );
}

/**
 * Make sure `target` holds bytes whose SHA-256 is `sha256` (hex), publishing
 * `upload` there if it doesn't yet.
 *
 * S3 checks a presigned POST that pins `x-amz-checksum-sha256` on the way in,
 * and keeps its SHA-256. A presigned PUT binds no bytes, so it targets `upload`
 * instead: S3 computes its SHA-256 while copying it to `checked`, which no URL
 * is signed for, and only that copy is published. A client writing to `upload`
 * between the check and the publish changes nothing.
 */
export async function ensureObjectSha256(input: {
  sha256: string;
  target: S3Object;
  upload: S3Object;
  checked: S3Object;
}): Promise<"stored" | "published" | "missing" | "mismatch"> {
  const { target, upload, checked } = input;
  const checksum = toS3ChecksumSha256(input.sha256);

  if ((await getObjectSha256(target)) === checksum) {
    return "stored";
  }

  const copy = await nullIfMissing(copyObjectWithSha256(upload, checked));
  if (!copy) {
    return "missing";
  }
  if (copy.CopyObjectResult?.ChecksumSHA256 !== checksum) {
    return "mismatch";
  }

  await copyObjectWithSha256(checked, target);
  return "published";
}
