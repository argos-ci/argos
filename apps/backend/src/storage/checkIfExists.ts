import { HeadObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import type { HeadObjectCommandInput, S3Client } from "@aws-sdk/client-s3";

import { findFirst } from "@/util/find-first";

import { S3_CLIENT_MAX_SOCKETS } from "./s3";

/**
 * Whether an S3 request failed because the object isn't there.
 *
 * Without `s3:ListBucket`, S3 answers a missing key with 403, not 404.
 */
export function checkIsMissingObjectError(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.$metadata.httpStatusCode === 403 ||
      error.$metadata.httpStatusCode === 404)
  );
}

/**
 * The result of an S3 request on an object, or `null` when the object isn't
 * there.
 */
export async function nullIfMissing<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (checkIsMissingObjectError(error)) {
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
 * Find a key with no object in the bucket, or `null` when all are there.
 */
export function findMissingKey(input: {
  s3: S3Client;
  Bucket: string;
  keys: string[];
}): Promise<string | null> {
  const { s3, Bucket, keys } = input;
  return findFirst(
    keys,
    async (Key) => ((await checkIfExists({ s3, Bucket, Key })) ? null : Key),
    S3_CLIENT_MAX_SOCKETS,
  );
}
