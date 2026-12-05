import { HeadObjectCommand } from "@aws-sdk/client-s3";
import type { TransactionOrKnex } from "objection";

import config from "@/config";
import { Media, MediaDiff, MediaVersion } from "@/database/models";
import { nullIfMissing } from "@/storage/checkIfExists";
import { deleteObjects } from "@/storage/delete-objects";
import { getS3Client, toS3ChecksumSha256 } from "@/storage/s3";

import { recordDeletedMediaUploads } from "./billed-uploads";
import { getMediaHashFromKey } from "./key";

/**
 * Read an uploaded object's metadata, or `null` when it isn't there.
 *
 * A missing object is a normal answer — the caller finalized before the upload
 * finished, or the same bytes have never been uploaded before — not an error.
 *
 * `verified` says S3 stored a SHA-256 equal to the hash the key names. Only an
 * upload through the signed policy stores one, and S3 refuses bytes that don't
 * match it, so an unverified object was uploaded before the policy signed it.
 */
export async function headMediaObject(key: string): Promise<{
  size: number;
  contentType: string | null;
  verified: boolean;
} | null> {
  const result = await nullIfMissing(
    getS3Client().send(
      new HeadObjectCommand({
        Bucket: config.get("s3.screenshotsBucket"),
        Key: key,
        // Without this S3 omits stored checksums from HEAD responses.
        ChecksumMode: "ENABLED",
      }),
    ),
  );
  if (!result) {
    return null;
  }
  const hash = getMediaHashFromKey(key);
  return {
    size: result.ContentLength ?? 0,
    contentType: result.ContentType ?? null,
    verified:
      hash !== null && result.ChecksumSHA256 === toS3ChecksumSha256(hash),
  };
}

/**
 * Delete media objects from storage.
 *
 * Tolerates keys that are already gone: the purge job and an explicit delete can
 * both reach the same media, and S3 reports a missing key as a successful delete
 * anyway.
 *
 * Private on purpose — every caller goes through
 * {@link deleteUnreferencedMediaObjects} or
 * {@link deleteUnreferencedMediaDiffObjects}, so none of them can forget the
 * shared-key check.
 */
async function deleteMediaObjects(keys: string[]): Promise<void> {
  const unique = [...new Set(keys)].filter(Boolean);
  if (unique.length === 0) {
    return;
  }
  await deleteObjects({
    s3: getS3Client(),
    Bucket: config.get("s3.screenshotsBucket"),
    keys: unique,
  });
}

/**
 * Delete the objects among these keys that nothing points at any more.
 *
 * The shared body of both delete paths, because getting it wrong is silent
 * either way round: delete an object something still references and the row
 * looks fine with its bytes gone; keep one nothing references and it is paid for
 * forever. `findReferenced` is the only part that differs — which table still
 * claims a key.
 */
async function deleteUnreferencedObjects(args: {
  keys: (string | null | undefined)[];
  findReferenced: (keys: string[]) => Promise<Set<string>>;
}): Promise<void> {
  const keys = [
    ...new Set(
      args.keys.filter(
        (key): key is string => typeof key === "string" && key.length > 0,
      ),
    ),
  ];

  if (keys.length === 0) {
    return;
  }

  const inUse = await args.findReferenced(keys);

  await deleteMediaObjects(keys.filter((key) => !inUse.has(key)));
}

/**
 * Delete media objects, keeping any that another version still serves.
 *
 * Keys are content-addressed and namespaced per project, so the same file
 * uploaded twice gets two version rows pointing at one object. Versions make this
 * routine rather than a corner case: reverting a screenshot to what it was two
 * uploads ago produces a new version with an already-stored key. Deleting the
 * object because one version went away would break the others, and nothing would
 * ever notice — the surviving rows still look fine, their bytes are simply gone.
 *
 * Every path that removes bytes goes through here: an explicit delete, a rejected
 * upload, and the retention purge.
 */
export async function deleteUnreferencedMediaObjects(args: {
  keys: (string | null | undefined)[];
  /** Versions whose references don't count — the rows being deleted. */
  excludeVersionIds: string[];
}): Promise<void> {
  await deleteUnreferencedObjects({
    keys: args.keys,
    findReferenced: async (keys) => {
      const query = MediaVersion.query().select("key").whereIn("key", keys);

      if (args.excludeVersionIds.length > 0) {
        query.whereNotIn("id", args.excludeVersionIds);
      }

      return new Set((await query).map((row) => row.key));
    },
  });
}

/**
 * Delete before/after diff masks, keeping any that another pair still shows.
 *
 * The same hazard as {@link deleteUnreferencedMediaObjects}: mask keys are
 * content-addressed too, so a pair that changed in exactly the way another pair
 * did shares one object. These bytes are derived rather than uploaded, so
 * nothing regenerates them on demand — deleting one another pair still points at
 * would leave that pair showing a broken overlay.
 */
export async function deleteUnreferencedMediaDiffObjects(args: {
  keys: (string | null | undefined)[];
  /** Diffs whose references don't count — the rows being deleted. */
  excludeDiffIds: string[];
}): Promise<void> {
  await deleteUnreferencedObjects({
    keys: args.keys,
    findReferenced: async (keys) => {
      const query = MediaDiff.query().select("key").whereIn("key", keys);

      if (args.excludeDiffIds.length > 0) {
        query.whereNotIn("id", args.excludeDiffIds);
      }

      // `whereIn` over non-null keys can only match non-null rows; the column is
      // nullable, so the compiler has to be told.
      return new Set(
        (await query)
          .map((row) => row.key)
          .filter((key): key is string => key !== null),
      );
    },
  });
}

/**
 * The masks computed from these versions, and the rows naming them.
 *
 * Every path that deletes a media version has to collect these *first*: the
 * `media_diffs` rows cascade off the foreign key, so once the versions are gone
 * nothing names the objects any more and no later pass can find them. Callers
 * hand the result to {@link deleteUnreferencedMediaDiffObjects}.
 */
export async function getMediaDiffObjects(
  versionIds: string[],
  trx?: TransactionOrKnex,
): Promise<{ keys: string[]; diffIds: string[] }> {
  if (versionIds.length === 0) {
    return { keys: [], diffIds: [] };
  }

  const diffs = await MediaDiff.query(trx)
    .select("id", "key")
    .whereNotNull("key")
    .where((builder) => {
      builder
        .whereIn("beforeMediaVersionId", versionIds)
        .orWhereIn("afterMediaVersionId", versionIds);
    });

  return {
    keys: diffs.map((diff) => diff.key).filter((key) => key !== null),
    diffIds: diffs.map((diff) => diff.id),
  };
}

export type DeletedMediaObjects = { versionKeys: string[]; diffKeys: string[] };

/**
 * Delete media, their whole history included, and return the keys of their
 * objects and of the masks computed from them. Both are read first: versions
 * and masks cascade with the media, and nothing names the objects after. Hand
 * the result to {@link deleteDeletedMediaObjects} once `trx` commits, since
 * dropping bytes before a rollback would lose them for media still there.
 *
 * The uploads stay billed: see {@link recordDeletedMediaUploads}.
 */
export async function deleteMediaRows(
  mediaIds: string[],
  trx: TransactionOrKnex,
): Promise<DeletedMediaObjects> {
  const versions = await MediaVersion.query(trx)
    .select("id", "mediaId", "key", "uploadedAt", "billedUnits")
    .whereIn("mediaId", mediaIds);
  const diffs = await getMediaDiffObjects(
    versions.map((version) => version.id),
    trx,
  );
  await recordDeletedMediaUploads(versions, trx);
  await Media.query(trx).whereIn("id", mediaIds).delete();
  return {
    versionKeys: versions.map((version) => version.key),
    diffKeys: diffs.keys,
  };
}

/**
 * Delete the objects of media {@link deleteMediaRows} deleted, keeping those
 * other media still serve. No exclusions: nothing references the deleted rows.
 */
export async function deleteDeletedMediaObjects(
  objects: DeletedMediaObjects,
): Promise<void> {
  await Promise.all([
    deleteUnreferencedMediaObjects({
      keys: objects.versionKeys,
      excludeVersionIds: [],
    }),
    deleteUnreferencedMediaDiffObjects({
      keys: objects.diffKeys,
      excludeDiffIds: [],
    }),
  ]);
}
