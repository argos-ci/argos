import { HeadObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import type { HeadObjectCommandInput, S3Client } from "@aws-sdk/client-s3";

import { findFirst } from "@/util/find-first";

import { S3_CLIENT_MAX_SOCKETS } from "./s3";

/**
 * The result of an S3 request on an object, or `null` when the object isn't
 * there.
 *
 * Without `s3:ListBucket`, S3 answers a missing key with 403, not 404.
 */
export async function nullIfMissing<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (
      error instanceof S3ServiceException &&
      (error.$metadata.httpStatusCode === 403 ||
        error.$metadata.httpStatusCode === 404)
    ) {
      return null;
    }
    throw error;
  }
}

/**
 * Check if an object exists in S3.
 */
export async function checkIfExists({
  s3,
  ...input
}: { s3: S3Client } & HeadObjectCommandInput) {
  return (await nullIfMissing(s3.send(new HeadObjectCommand(input)))) !== null;
}

/**
 * Find an item whose object is not in the bucket, or `null` when all are.
 */
export async function findMissingObject<T>({
  s3,
  Bucket,
  items,
  getKey,
}: {
  s3: S3Client;
  Bucket: string;
  items: T[];
  getKey: (item: T) => string;
}): Promise<T | null> {
  return findFirst(
    items,
    async (item) =>
      (await checkIfExists({ s3, Bucket, Key: getKey(item) })) ? null : item,
    S3_CLIENT_MAX_SOCKETS,
  );
}
