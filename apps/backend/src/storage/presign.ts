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

const RENEWAL_INTERVAL_MS = 60_000;

/** The last renewal of each client, shared by the files signed around it. */
const renewals = new WeakMap<
  S3Client,
  { startedAt: number; promise: Promise<void> }
>();

/**
 * S3 refuses a signed URL once the credentials that signed it expire, however
 * long the URL was signed for. The SDK keeps the credentials of the ECS role
 * until five minutes before that, so it would sign URLs that die early. ECS
 * always has newer ones, valid for hours.
 *
 * Other credentials may never last long enough (a developer's session), and the
 * endpoint may be down: a renewal that didn't help is not retried for a minute.
 */
async function renewCredentialsExpiringWithin(
  s3: S3Client,
  seconds: number,
): Promise<void> {
  if (checkOutlives(await s3.config.credentials(), seconds)) {
    return;
  }
  const last = renewals.get(s3);
  if (last && Date.now() - last.startedAt < RENEWAL_INTERVAL_MS) {
    return last.promise;
  }
  const promise = renewCredentials(s3, seconds);
  renewals.set(s3, { startedAt: Date.now(), promise });
  return promise;
}

async function renewCredentials(s3: S3Client, seconds: number): Promise<void> {
  try {
    const credentials = await s3.config.credentials({ forceRefresh: true });
    if (!checkOutlives(credentials, seconds)) {
      logger.warn(
        { expiration: credentials.expiration, seconds },
        "AWS credentials expire before the URLs they sign",
      );
    }
  } catch (error) {
    // The current ones still sign a URL that works for a while.
    logger.error({ error }, "Failed to renew AWS credentials before signing");
  }
}

function checkOutlives(
  credentials: { expiration?: Date | undefined },
  seconds: number,
): boolean {
  const { expiration } = credentials;
  return !expiration || expiration.getTime() - Date.now() >= seconds * 1000;
}
