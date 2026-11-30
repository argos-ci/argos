import { invariant } from "@argos/util/invariant";
import {
  CopyObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { BatchGetCommand, BatchWriteCommand } from "@aws-sdk/lib-dynamodb";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import pRetry from "p-retry";

import config from "@/config";
import type { Deployment } from "@/database/models/Deployment";
import logger from "@/logger";
import { isMissingObjectError } from "@/storage/checkIfExists";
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
function getDeploymentContentKey(hash: string): string {
  return `content/${hash}`;
}

/**
 * Where a deployment's `uploadUrl` puts a file. A presigned PUT accepts any
 * bytes, so it never targets the shared content key.
 */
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

function getDeploymentsS3() {
  return {
    s3: getS3Client("us-east-1"),
    Bucket: config.get("deployments.bucketName"),
  };
}

/**
 * Sign the uploads of a file of a deployment.
 *
 * `postUrl` and `fields` are a POST policy for the content key. Every field is
 * an exact-match condition, and S3 refuses a body that doesn't hash to
 * `x-amz-checksum-sha256`, so only the bytes the key names can land there.
 *
 * `uploadUrl` is a PUT for CLIs that predate the POST. It targets a key of
 * this deployment, which finalize checks before publishing it.
 */
export async function signDeploymentContentUpload(input: {
  deploymentId: string;
  hash: string;
  contentType: string;
}): Promise<{
  postUrl: string;
  fields: Record<string, string>;
  uploadUrl: string;
}> {
  const { deploymentId, hash, contentType } = input;
  const { s3, Bucket } = getDeploymentsS3();
  const expiresIn = 1800; // 30 minutes
  const [post, uploadUrl] = await Promise.all([
    createPresignedPost(s3, {
      Bucket,
      Key: getDeploymentContentKey(hash),
      Expires: expiresIn,
      Fields: {
        "Content-Type": contentType,
        "x-amz-checksum-sha256": toS3ChecksumSha256(hash),
      },
    }),
    getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket,
        Key: getDeploymentUploadKey(deploymentId, hash),
        ContentType: contentType,
      }),
      { expiresIn },
    ),
  ]);
  return { postUrl: post.url, fields: post.fields, uploadUrl };
}

async function getStoredSha256(Key: string): Promise<string | null> {
  const { s3, Bucket } = getDeploymentsS3();
  try {
    const head = await s3.send(
      new HeadObjectCommand({
        Bucket,
        Key,
        // Without this S3 omits stored checksums from HEAD responses.
        ChecksumMode: "ENABLED",
      }),
    );
    return head.ChecksumSHA256 ?? null;
  } catch (error) {
    if (isMissingObjectError(error)) {
      return null;
    }
    throw error;
  }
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
  const contentKey = getDeploymentContentKey(hash);

  if ((await getStoredSha256(contentKey)) === checksum) {
    return "stored";
  }

  const checkedKey = getDeploymentCheckedUploadKey(deploymentId, hash);
  let checked;
  try {
    checked = await s3.send(
      new CopyObjectCommand({
        Bucket,
        Key: checkedKey,
        CopySource: `${Bucket}/${getDeploymentUploadKey(deploymentId, hash)}`,
        ChecksumAlgorithm: "SHA256",
      }),
    );
  } catch (error) {
    if (isMissingObjectError(error)) {
      return "missing";
    }
    throw error;
  }
  if (checked.CopyObjectResult?.ChecksumSHA256 !== checksum) {
    return "mismatch";
  }

  await s3.send(
    new CopyObjectCommand({
      Bucket,
      Key: contentKey,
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
  const problem = await findFirst(
    unregistered,
    async (file) => {
      const result = await ensureDeploymentContent({
        deploymentId: deployment.id,
        hash: file.content_hash,
      });
      switch (result) {
        case "stored":
          return null;
        case "published":
          publishedCount++;
          return null;
        case "missing":
        case "mismatch":
          return { file, result };
      }
    },
    S3_CLIENT_MAX_SOCKETS,
  );
  if (problem) {
    const { file } = problem;
    throw boom(
      400,
      problem.result === "missing"
        ? `No file was uploaded for ${file.path}. Upload every file in \`uploadFiles\`, then finalize the deployment.`
        : `The file uploaded for ${file.path} doesn't match its hash. Upload the file the hash was computed from, then finalize the deployment.`,
    );
  }

  // S3 can't bind a presigned PUT to the SHA-256 its key declares, so
  // `uploadUrl` is deprecated. The log counts the clients still on it.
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
