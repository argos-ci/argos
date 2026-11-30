import config from "@/config";

import { UPLOAD_EXPIRES_IN_SECONDS } from "./checksum-post";
import { ensureObjectSha256, type S3Object } from "./object-sha256";
import { getUploadObject } from "./public-files";
import { getS3Client } from "./s3";
import { getSignedObjectUrl } from "./signed-url";

/**
 * The file of a screenshot or a Playwright trace. Its key is the SHA-256 of
 * its bytes, and every project shares it.
 */
export function getScreenshotFileObject(key: string): S3Object {
  return {
    s3: getS3Client(),
    Bucket: config.get("s3.screenshotsBucket"),
    Key: key,
  };
}

/**
 * Where a legacy PUT puts a file of a build. Not in the screenshots bucket,
 * whose objects never expire: `uploads/` expires it after a day. The app
 * leaves it there once published, since another request of the build may be
 * checking the same key.
 */
function getLegacyUploadObject(buildId: string, key: string): S3Object {
  return getUploadObject(`builds/${buildId}/${key}`);
}

/** A copy of a legacy upload that no signed URL can write to. */
function getCheckedLegacyUploadObject(buildId: string, key: string): S3Object {
  return getUploadObject(`builds/${buildId}/checked/${key}`);
}

/**
 * Sign a PUT of a file of a build, for SDKs that predate the POST
 * (`screenshotKeys`, `@argos-ci/core` < 6.1.0). It lands in an upload of the
 * build, which {@link ensureScreenshotFile} checks before publishing it.
 */
export function signLegacyScreenshotUpload(input: {
  buildId: string;
  key: string;
}): Promise<string> {
  const { s3, Bucket, Key } = getLegacyUploadObject(input.buildId, input.key);
  return getSignedObjectUrl({
    s3,
    Bucket,
    Key,
    expiresIn: UPLOAD_EXPIRES_IN_SECONDS,
    method: "PUT",
  });
}

/**
 * Make sure the file of `key` holds the bytes the key names, publishing the
 * build's legacy upload of it if it doesn't yet.
 */
export function ensureScreenshotFile(input: { buildId: string; key: string }) {
  const { buildId, key } = input;
  return ensureObjectSha256({
    sha256: key,
    target: getScreenshotFileObject(key),
    upload: getLegacyUploadObject(buildId, key),
    checked: getCheckedLegacyUploadObject(buildId, key),
  });
}
