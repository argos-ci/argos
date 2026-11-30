import { createPresignedPost } from "@aws-sdk/s3-presigned-post";

import { toS3ChecksumSha256, type S3Client } from "./s3";

/**
 * Sign a POST that S3 accepts only for the bytes `sha256` names, with an
 * exact content type and a size within `[minBytes, maxBytes]`.
 *
 * S3 enforces the policy itself, so a mistyped, oversized or corrupt upload is
 * refused before it lands in the bucket. Every field is an exact-match
 * condition, so the client can't swap the checksum, and S3 refuses a body that
 * doesn't hash to it.
 */
export async function signChecksumPost(input: {
  s3: S3Client;
  Bucket: string;
  Key: string;
  /** SHA-256 of the bytes, hex encoded. */
  sha256: string;
  contentType: string;
  minBytes: number;
  maxBytes: number;
}): Promise<{ url: string; fields: Record<string, string> }> {
  const { url, fields } = await createPresignedPost(input.s3, {
    Bucket: input.Bucket,
    Key: input.Key,
    Expires: 1800, // 30 minutes
    Fields: {
      "Content-Type": input.contentType,
      "x-amz-checksum-sha256": toS3ChecksumSha256(input.sha256),
    },
    Conditions: [["content-length-range", input.minBytes, input.maxBytes]],
  });
  return { url, fields };
}
