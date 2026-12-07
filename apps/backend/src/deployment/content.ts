import { invariant } from "@argos/util/invariant";
import {
  CopyObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { BatchGetCommand, BatchWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import pRetry from "p-retry";

import config from "@/config";
import type { Deployment } from "@/database/models/Deployment";
import logger from "@/logger";
import { nullIfMissing } from "@/storage/checkIfExists";
import {
  signChecksumPost,
  UPLOAD_EXPIRES_IN_SECONDS,
} from "@/storage/checksum-post";
import { getDynamoDBClient, getTableName } from "@/storage/dynamodb";
import {
  getS3Client,
  S3_CLIENT_MAX_SOCKETS,
  toS3ChecksumSha256,
} from "@/storage/s3";
import { chunk } from "@/util/chunk";
import { boom } from "@/util/error";
import { findFirst } from "@/util/find-first";

/**
 * The key of content in the deployments bucket, shared by every deployment
 * whose files hash to it.
 */
export function getDeploymentContentKey(hash: string): string {
  return `content/${hash}`;
}

/** Where a deployment's `uploadUrl` puts a file. */
function getDeploymentUploadKey(deploymentId: string, hash: string): string {
  return `uploads/${deploymentId}/${hash}`;
}

/** A copy of an upload that no signed URL can write to. */
function getDeploymentCheckedUploadKey(
  deploymentId: string,
  hash: string,
): string {
  return `uploads/${deploymentId}/checked/${hash}`;
}

export function getDeploymentsS3() {
  return {
    s3: getS3Client("us-east-1"),
    Bucket: config.get("deployments.bucketName"),
  };
}

const MEGABYTE = 1024 * 1024;
export const MAX_DEPLOYMENT_FILE_MB = 100;
const MAX_DEPLOYMENT_FILE_BYTES = MAX_DEPLOYMENT_FILE_MB * MEGABYTE;

export function assertDeploymentFileSizes(
  files: { path: string; size: number }[],
): void {
  const oversized = files.find((file) => file.size > MAX_DEPLOYMENT_FILE_BYTES);
  if (oversized) {
    throw boom(
      400,
      `${oversized.path} is ${Math.ceil(oversized.size / MEGABYTE)} MB, over the ${MAX_DEPLOYMENT_FILE_MB} MB limit for a deployment file. Make it smaller or leave it out of the deployment.`,
    );
  }
}

/**
 * Sign the uploads of a file of a deployment.
 *
 * `postUrl` and `fields` are a POST policy for the content key, so only the
 * bytes the key names can land there.
 *
 * `uploadUrl` is a PUT for CLIs that predate the POST. It targets a key of
 * this deployment, which finalize checks before publishing it.
 *
 * Both accept exactly `size` bytes: the client picks the hash, so the size it
 * declares is what keeps a file under {@link MAX_DEPLOYMENT_FILE_BYTES}.
 */
export async function signDeploymentContentUpload(input: {
  deploymentId: string;
  hash: string;
  size: number;
  contentType: string;
}) {
  const { deploymentId, hash, size, contentType } = input;
  invariant(
    size <= MAX_DEPLOYMENT_FILE_BYTES,
    "the file size is checked before signing its upload",
  );
  const { s3, Bucket } = getDeploymentsS3();
  const [post, uploadUrl] = await Promise.all([
    signChecksumPost({
      s3,
      Bucket,
      Key: getDeploymentContentKey(hash),
      sha256: hash,
      contentType,
      minBytes: size,
      maxBytes: size,
    }),
    getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket,
        Key: getDeploymentUploadKey(deploymentId, hash),
        ContentType: contentType,
        ContentLength: size,
      }),
      { expiresIn: UPLOAD_EXPIRES_IN_SECONDS },
    ),
  ]);
  return { postUrl: post.url, fields: post.fields, uploadUrl };
}

/** The SHA-256 S3 stored with the content of `hash`, if it holds any. */
export async function getDeploymentContentSha256(
  hash: string,
): Promise<string | null> {
  const { s3, Bucket } = getDeploymentsS3();
  const head = await nullIfMissing(
    s3.send(
      new HeadObjectCommand({
        Bucket,
        Key: getDeploymentContentKey(hash),
        // Without this S3 omits stored checksums from HEAD responses.
        ChecksumMode: "ENABLED",
      }),
    ),
  );
  return head?.ChecksumSHA256 ?? null;
}

/**
 * Make sure the content key of `hash` holds bytes that hash to it.
 *
 * S3 checks a POST upload on the way in and keeps its SHA-256. A PUT upload
 * sits in the deployment's upload key without one: S3 computes it while
 * copying the upload to a key no URL is signed for, and only that copy is
 * published, so a client writing to its upload key in between changes nothing.
 */
async function ensureDeploymentContent(input: {
  deploymentId: string;
  hash: string;
}): Promise<"stored" | "published" | "missing" | "mismatch"> {
  const { deploymentId, hash } = input;
  const { s3, Bucket } = getDeploymentsS3();
  const checksum = toS3ChecksumSha256(hash);

  if ((await getDeploymentContentSha256(hash)) === checksum) {
    return "stored";
  }

  const checkedKey = getDeploymentCheckedUploadKey(deploymentId, hash);
  const checked = await nullIfMissing(
    s3.send(
      new CopyObjectCommand({
        Bucket,
        Key: checkedKey,
        CopySource: `${Bucket}/${getDeploymentUploadKey(deploymentId, hash)}`,
        ChecksumAlgorithm: "SHA256",
      }),
    ),
  );
  if (!checked) {
    return "missing";
  }
  if (checked.CopyObjectResult?.ChecksumSHA256 !== checksum) {
    return "mismatch";
  }

  await s3.send(
    new CopyObjectCommand({
      Bucket,
      Key: getDeploymentContentKey(hash),
      CopySource: `${Bucket}/${checkedKey}`,
      ChecksumAlgorithm: "SHA256",
    }),
  );
  return "published";
}

/**
 * Batch check which hashes already exist in the files table.
 */
export async function getExistingHashes(
  hashes: Set<string>,
): Promise<Set<string>> {
  const hashesArray = Array.from(hashes);
  const dynamo = getDynamoDBClient();
  const tableName = getTableName("files");
  const existing = new Set<string>();

  await Promise.all(
    // DynamoDB BatchGetItem supports max 100 keys per request
    chunk(hashesArray, 100).map(async (batch) => {
      try {
        await pRetry(
          async () => {
            const request = batch.map((hash) => ({ content_hash: hash }));
            const result = await dynamo.send(
              new BatchGetCommand({
                RequestItems: {
                  [tableName]: {
                    Keys: request,
                    ProjectionExpression: "content_hash",
                  },
                },
              }),
            );

            for (const item of result.Responses?.[tableName] ?? []) {
              existing.add(item["content_hash"] as string);
            }

            const unprocessedKeys =
              result.UnprocessedKeys?.[tableName]?.Keys ?? [];
            if (unprocessedKeys.length > 0) {
              batch = unprocessedKeys.map((key) => {
                const contentHash = key["content_hash"];
                invariant(
                  typeof contentHash === "string",
                  "Invalid content hash",
                );
                return contentHash;
              });
              throw new Error(
                `DynamoDB returned ${unprocessedKeys.length} unprocessed file keys`,
              );
            }
          },
          {
            retries: 5,
          },
        );
      } catch {
        throw boom(
          500,
          `Failed to read existing file hashes after retries (${batch.length} unprocessed keys remain)`,
        );
      }
    }),
  );

  return existing;
}

/**
 * Register a deployment's content in the files table so future deployments
 * skip uploading it. Hashes already registered are left as they are.
 *
 * The table is shared by every project, and `createDeployment` hands out no
 * upload for a registered hash. A hash is registered only once the bucket
 * holds bytes S3 has checked against it: otherwise a client could leave every
 * later deployment with that hash serving a missing file, or its own bytes.
 */
export async function registerDeploymentContent(input: {
  deployment: Deployment;
  files: { content_hash: string; content_type: string; path: string }[];
}) {
  const { deployment, files } = input;
  const fileByHash = new Map(files.map((file) => [file.content_hash, file]));
  const registered = await getExistingHashes(new Set(fileByHash.keys()));
  const unregistered = [...fileByHash.values()].filter(
    (file) => !registered.has(file.content_hash),
  );

  let publishedCount = 0;
  const error = await findFirst(
    unregistered,
    async (file) => {
      switch (
        await ensureDeploymentContent({
          deploymentId: deployment.id,
          hash: file.content_hash,
        })
      ) {
        case "stored":
          return null;
        case "published":
          publishedCount++;
          return null;
        case "missing":
          return boom(
            400,
            `No file was uploaded for ${file.path}. Upload every file in \`uploadFiles\`, then finalize the deployment.`,
          );
        case "mismatch":
          return boom(
            400,
            `The file uploaded for ${file.path} doesn't match its hash. Upload the file the hash was computed from, then finalize the deployment.`,
          );
      }
    },
    S3_CLIENT_MAX_SOCKETS,
  );
  if (error) {
    throw error;
  }

  // Tells when no CLI uses the deprecated `uploadUrl` any more, so it can go.
  if (publishedCount > 0) {
    logger.info(
      {
        projectId: deployment.projectId,
        deploymentId: deployment.id,
        authSource: deployment.authSource,
        fileCount: publishedCount,
      },
      "Legacy deployment upload published",
    );
  }

  const dynamo = getDynamoDBClient();
  const tableName = getTableName("files");
  // DynamoDB BatchWriteItem supports max 25 items per request
  for (const batch of chunk(unregistered, 25)) {
    let requests = batch.map((file) => ({
      PutRequest: {
        Item: {
          content_hash: file.content_hash,
          s3_key: getDeploymentContentKey(file.content_hash),
          content_type: file.content_type,
          created_at: new Date().toISOString(),
        },
      },
    }));

    try {
      await pRetry(
        async () => {
          const result = await dynamo.send(
            new BatchWriteCommand({
              RequestItems: {
                [tableName]: requests,
              },
            }),
          );

          requests =
            (result.UnprocessedItems?.[tableName] as
              | typeof requests
              | undefined) ?? [];
          if (requests.length > 0) {
            throw new Error(
              `DynamoDB returned ${requests.length} unprocessed file hashes`,
            );
          }
        },
        {
          retries: 5,
        },
      );
    } catch {
      throw boom(
        500,
        `Failed to register file hashes after retries (${requests.length} unprocessed items remain)`,
      );
    }
  }
}
