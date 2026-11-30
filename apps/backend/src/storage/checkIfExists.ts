import { HeadObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import type { HeadObjectCommandInput, S3Client } from "@aws-sdk/client-s3";

/**
 * Check if an object exists in S3.
 */
export async function checkIfExists({
  s3,
  ...input
}: { s3: S3Client } & HeadObjectCommandInput) {
  try {
    await s3.send(new HeadObjectCommand(input));
    return true;
  } catch (error) {
    // Without `s3:ListBucket`, S3 answers a missing key with 403, not 404.
    if (
      error instanceof S3ServiceException &&
      (error.$metadata.httpStatusCode === 403 ||
        error.$metadata.httpStatusCode === 404)
    ) {
      return false;
    }
    throw error;
  }
}

/**
 * The S3 client's socket pool: more requests in flight would only queue.
 */
const CHECK_CONCURRENCY = 50;

/**
 * Find an item whose object is not in the bucket, or `null` when all are.
 *
 * Stops at the first missing object, so a request listing thousands of keys it
 * never uploaded costs a few dozen requests, not one per key.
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
  const pending = [...items];
  const check = async (): Promise<T | null> => {
    try {
      for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
        if (!(await checkIfExists({ s3, Bucket, Key: getKey(item) }))) {
          return item;
        }
      }
      return null;
    } finally {
      // The first worker to stop, missing object or error, stops the others.
      pending.length = 0;
    }
  };
  const found = await Promise.all(
    Array.from({ length: Math.min(CHECK_CONCURRENCY, items.length) }, check),
  );
  return found.find((item) => item !== null) ?? null;
}
