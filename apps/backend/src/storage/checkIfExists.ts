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
