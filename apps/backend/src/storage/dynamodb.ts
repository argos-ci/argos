import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

import config from "@/config";

let client: DynamoDBDocumentClient;

/**
 * Create a DynamoDB client, on DynamoDB Local when an endpoint is configured.
 */
export function createDynamoDBClient(): DynamoDBClient {
  const endpoint = config.get("dynamodb.endpoint");
  if (!endpoint) {
    return new DynamoDBClient({ region: "us-east-1" });
  }
  return new DynamoDBClient({
    region: "us-east-1",
    endpoint,
    // DynamoDB Local accepts any credentials, so it runs without an AWS
    // session. Fixed ones also keep every process on the same tables when it
    // runs without `-sharedDb`, where it keeps a database per access key.
    credentials: { accessKeyId: "local", secretAccessKey: "local" },
  });
}

/**
 * Get the DynamoDB Document client instance.
 */
export function getDynamoDBClient(): DynamoDBDocumentClient {
  if (!client) {
    client = DynamoDBDocumentClient.from(createDynamoDBClient(), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return client;
}

/**
 * Get the DynamoDB table name with the stage prefix.
 */
export function getTableName(
  name: string,
  stage: string = config.get("dynamodb.stage"),
): string {
  return `${stage}_${name}`;
}
