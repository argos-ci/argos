import { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import type { DeleteObjectsCommandOutput, S3Client } from "@aws-sdk/client-s3";

import { chunk } from "@/util/chunk";

/** What one `DeleteObjects` call accepts. */
const MAX_KEYS_PER_CALL = 1000;

/**
 * Delete objects, in as many calls as it takes, and return the ones S3 failed
 * to delete: it lists them in a successful response. A missing key counts as
 * deleted.
 */
export async function deleteObjects(input: {
  s3: S3Client;
  Bucket: string;
  keys: string[];
}): Promise<NonNullable<DeleteObjectsCommandOutput["Errors"]>> {
  const { s3, Bucket, keys } = input;
  const errors: NonNullable<DeleteObjectsCommandOutput["Errors"]> = [];
  for (const batch of chunk(keys, MAX_KEYS_PER_CALL)) {
    const result = await s3.send(
      new DeleteObjectsCommand({
        Bucket,
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    errors.push(...(result.Errors ?? []));
  }
  return errors;
}
