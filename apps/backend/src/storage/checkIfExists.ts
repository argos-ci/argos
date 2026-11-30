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
 * Find a key whose object is not in the bucket, or `null` when all are.
 *
 * Stops at the first missing object, so a request listing thousands of keys it
 * never uploaded costs a few dozen requests, not one per key.
 */
export async function findMissingObject(input: {
  s3: S3Client;
  Bucket: string;
  keys: string[];
}): Promise<string | null> {
  const { s3, Bucket, keys } = input;
  const pending = [...keys];
  let missing: string | null = null;
  const check = async () => {
    try {
      for (let Key = pending.pop(); Key !== undefined; Key = pending.pop()) {
        if (!(await checkIfExists({ s3, Bucket, Key }))) {
          missing = Key;
          pending.length = 0;
        }
      }
    } catch (error) {
      pending.length = 0;
      throw error;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CHECK_CONCURRENCY, keys.length) }, check),
  );
  return missing;
}
