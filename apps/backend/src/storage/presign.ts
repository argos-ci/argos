import type {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  createPresignedPost,
  type PresignedPostOptions,
} from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import logger from "@/logger";

/** Sign a URL for the request, valid for `expiresIn` seconds. */
export async function presignUrl(
  s3: S3Client,
  command: GetObjectCommand | PutObjectCommand,
  options: { expiresIn: number },
): Promise<string> {
  await renewCredentialsExpiringWithin(s3, options.expiresIn);
  return getSignedUrl(s3, command, options);
}

/** Sign a POST policy, valid for `Expires` seconds. */
export async function presignPost(
  s3: S3Client,
  options: PresignedPostOptions & { Expires: number },
) {
  await renewCredentialsExpiringWithin(s3, options.Expires);
  return createPresignedPost(s3, options);
}

/**
 * S3 refuses a signed URL once the credentials that signed it expire, however
 * long the URL was signed for. The SDK keeps the credentials of the ECS role
 * until five minutes before that, so it would sign URLs that die early. ECS
 * always has newer ones, valid for hours.
 */
async function renewCredentialsExpiringWithin(
  s3: S3Client,
  seconds: number,
): Promise<void> {
  const { expiration } = await s3.config.credentials();
  if (!expiration || expiration.getTime() - Date.now() >= seconds * 1000) {
    return;
  }
  try {
    await s3.config.credentials({ forceRefresh: true });
  } catch (error) {
    // The current ones still sign a URL that works for a while.
    logger.error({ error }, "Failed to renew AWS credentials before signing");
  }
}
