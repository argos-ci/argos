import { setTimeout as sleep } from "node:timers/promises";
import { BatchWriteCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import pRetry from "p-retry";
import { z } from "zod";

import { Deployment } from "@/database/models";
import { deleteObjects } from "@/storage/delete-objects";
import { getDynamoDBClient, getTableName } from "@/storage/dynamodb";
import { forEachChunk } from "@/util/batch";
import { chunk } from "@/util/chunk";

import { getDeploymentContentKey, getDeploymentsS3 } from "./content";

/** Deployments deleted per batch: each costs a query for its file entries. */
const BATCH_SIZE = 50;

/** Hashes looked up at once in the `content_hash` index. */
const LOOKUP_CONCURRENCY = 25;

/**
 * How long a write takes to reach the `content_hash` index, which DynamoDB
 * updates asynchronously, usually within a second.
 */
const INDEX_PROPAGATION_MS = 5000;

const DeploymentFileSchema = z.object({
  deployment_id: z.string(),
  path: z.string(),
  content_hash: z.string(),
});

type DeploymentFile = z.infer<typeof DeploymentFileSchema>;

/**
 * Delete deployments with their file entries and the content no other
 * deployment serves, until `deadline`. Returns whether all are gone.
 */
export async function deleteDeployments(
  deploymentIds: string[],
  deadline: number,
): Promise<boolean> {
  return forEachChunk(
    deadline,
    deploymentIds,
    BATCH_SIZE,
    deleteDeploymentBatch,
  );
}

/**
 * Content is keyed by its hash and shared by every project, so it goes only
 * when no other deployment's entries name it. The entries of these
 * deployments go last: until then a failed run leaves them naming the content
 * the next one checks again.
 */
async function deleteDeploymentBatch(ids: string[]): Promise<void> {
  const entries = (await Promise.all(ids.map(getDeploymentFiles))).flat();
  const deleted = new Set(ids);
  const unused = await findUnusedContent(
    [...new Set(entries.map((entry) => entry.content_hash))],
    deleted,
  );

  if (unused.length > 0) {
    // A deployment created before the registration goes reads the content as
    // stored and uploads nothing. Its entries are written at creation, so
    // looking again once they reached the index keeps the content it serves.
    // One created after uploads the content again.
    await batchWrite(
      getTableName("files"),
      unused.map((hash) => ({
        DeleteRequest: { Key: { content_hash: hash } },
      })),
    );
    await sleep(INDEX_PROPAGATION_MS);
    const stillUnused = await findUnusedContent(unused, deleted);
    const [error] = await deleteObjects({
      ...getDeploymentsS3(),
      keys: stillUnused.map(getDeploymentContentKey),
    });
    if (error) {
      throw new Error(
        `Failed to delete ${error.Key} from the deployments bucket: ${error.Code}`,
      );
    }
  }

  await batchWrite(
    getTableName("deployment_files"),
    entries.map((entry) => ({
      DeleteRequest: {
        Key: { deployment_id: entry.deployment_id, path: entry.path },
      },
    })),
  );
  await Deployment.query().whereIn("id", ids).delete();
}

async function getDeploymentFiles(
  deploymentId: string,
): Promise<DeploymentFile[]> {
  const entries: DeploymentFile[] = [];
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const result = await getDynamoDBClient().send(
      new QueryCommand({
        TableName: getTableName("deployment_files"),
        KeyConditionExpression: "deployment_id = :id",
        ExpressionAttributeValues: { ":id": deploymentId },
        // `path` is a reserved word.
        ExpressionAttributeNames: { "#path": "path" },
        ProjectionExpression: "deployment_id, #path, content_hash",
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );
    entries.push(
      ...(result.Items ?? []).map((item) => DeploymentFileSchema.parse(item)),
    );
    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return entries;
}

/** The hashes no deployment outside `deleted` names. */
async function findUnusedContent(
  hashes: string[],
  deleted: Set<string>,
): Promise<string[]> {
  const unused: string[] = [];
  for (const group of chunk(hashes, LOOKUP_CONCURRENCY)) {
    const used = await Promise.all(
      group.map((hash) => checkIsContentUsed(hash, deleted)),
    );
    unused.push(...group.filter((_hash, index) => !used[index]));
  }
  return unused;
}

async function checkIsContentUsed(
  hash: string,
  deleted: Set<string>,
): Promise<boolean> {
  let exclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const result = await getDynamoDBClient().send(
      new QueryCommand({
        TableName: getTableName("deployment_files"),
        IndexName: "content_hash",
        KeyConditionExpression: "content_hash = :hash",
        ExpressionAttributeValues: { ":hash": hash },
        ProjectionExpression: "deployment_id",
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );
    if (
      (result.Items ?? []).some((item) => !deleted.has(item["deployment_id"]))
    ) {
      return true;
    }
    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return false;
}

type DeleteRequest = {
  DeleteRequest: { Key: Record<string, string> };
};

/** Write requests 25 at a time, the most DynamoDB takes, retrying what it skips. */
async function batchWrite(
  tableName: string,
  requests: DeleteRequest[],
): Promise<void> {
  for (const batch of chunk(requests, 25)) {
    let pending = batch;
    await pRetry(
      async () => {
        const result = await getDynamoDBClient().send(
          new BatchWriteCommand({ RequestItems: { [tableName]: pending } }),
        );
        const unprocessed = result.UnprocessedItems?.[tableName] ?? [];
        pending = unprocessed.flatMap((request) =>
          request.DeleteRequest?.Key
            ? [{ DeleteRequest: { Key: request.DeleteRequest.Key } }]
            : [],
        );
        if (pending.length > 0) {
          throw new Error(
            `DynamoDB left ${pending.length} deletes from ${tableName} unprocessed`,
          );
        }
      },
      { retries: 5 },
    );
  }
}
