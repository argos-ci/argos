import { invariant } from "@argos/util/invariant";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { COMPONENT_MANIFEST_PATH, type StorybookContext } from "@storybook/mcp";
import { LRUCache } from "lru-cache";

import {
  getDeploymentContentKey,
  getDeploymentsS3,
} from "@/deployment/content";
import logger from "@/logger";
import { getDynamoDBClient, getTableName } from "@/storage/dynamodb";

type ManifestProvider = NonNullable<StorybookContext["manifestProvider"]>;

/**
 * The deployment path of a file the Storybook MCP asks for, which it names
 * relative to the Storybook root: `./manifests/components.json`, or a `$ref`
 * of the manifest it resolved, such as `./services/core/docgen/button.json`.
 * `null` for a path that leaves the root.
 */
export function getManifestFilePath(path: string): string | null {
  const filePath = path.replace(/^\.\//, "");
  const segments = filePath.split("/");
  if (
    filePath.includes("\\") ||
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    return null;
  }
  return filePath;
}

/**
 * Where `storybook build` writes the components manifest, which a deployment
 * needs to serve the Storybook MCP.
 */
export const STORYBOOK_COMPONENTS_MANIFEST_PATH = getManifestFilePath(
  COMPONENT_MANIFEST_PATH,
);
invariant(
  STORYBOOK_COMPONENTS_MANIFEST_PATH,
  "@storybook/mcp names its components manifest outside the Storybook root",
);

// The files of a ready deployment never change, and content is addressed by
// its hash, so neither cache can go stale.

const contentHashes = new LRUCache<
  string,
  { hash: string | null },
  { deploymentId: string; path: string }
>({
  max: 10_000,
  fetchMethod: async (_key, _stale, { context }) => {
    const result = await getDynamoDBClient().send(
      new GetCommand({
        TableName: getTableName("deployment_files"),
        Key: { deployment_id: context.deploymentId, path: context.path },
        ProjectionExpression: "content_hash",
      }),
    );
    const hash = result.Item?.["content_hash"];
    invariant(
      hash === undefined || typeof hash === "string",
      "A deployment file has a content hash that is not a string",
    );
    return { hash: hash ?? null };
  },
});

const contents = new LRUCache<string, string>({
  // In characters, manifests being mostly ASCII. lru-cache refuses a size of
  // 0, which an empty file has.
  maxSize: 64 * 1024 * 1024,
  sizeCalculation: (content) => Math.max(content.length, 1),
  fetchMethod: async (hash) => {
    const { s3, Bucket } = getDeploymentsS3();
    const result = await s3.send(
      new GetObjectCommand({ Bucket, Key: getDeploymentContentKey(hash) }),
    );
    invariant(result.Body, "S3 returned deployment content without a body");
    return result.Body.transformToString();
  },
});

async function readDeploymentFile(
  deploymentId: string,
  path: string,
): Promise<string | null> {
  const entry = await contentHashes.fetch(`${deploymentId}:${path}`, {
    context: { deploymentId, path },
  });
  invariant(entry, "The deployment file lookup returned nothing");
  if (!entry.hash) {
    return null;
  }
  const content = await contents.fetch(entry.hash);
  invariant(
    content !== undefined,
    "The deployment content read returned nothing",
  );
  return content;
}

/**
 * Serve the Storybook MCP the manifests of a deployment, from its files.
 */
export function createManifestProvider(deploymentId: string): ManifestProvider {
  return async (_request, path) => {
    const filePath = getManifestFilePath(path);
    let content: string | null = null;
    if (filePath) {
      try {
        content = await readDeploymentFile(deploymentId, filePath);
      } catch (error) {
        // The MCP answers the agent with a tool error, and reports nothing.
        logger.error(
          { error, deploymentId, path },
          "Failed to read a Storybook manifest",
        );
        throw error;
      }
    }
    if (content === null) {
      throw new Error(`This deployment has no file at ${path}.`);
    }
    return content;
  };
}
