import {
  DeploymentEnvironmentSchema,
  DeploymentStatusSchema,
} from "@argos/schemas/deployment";
import { z } from "zod";

import type { Deployment, DeploymentAlias } from "@/database/models";
import { getStorybookMcpUrl } from "@/storybook-mcp/url";

import { GitBranchSchema, GitCommitShaSchema } from "./git";

export const DeploymentSchema = z.object({
  id: z.string(),
  status: DeploymentStatusSchema,
  environment: DeploymentEnvironmentSchema,
  branch: GitBranchSchema,
  commitSha: GitCommitShaSchema,
  url: z.url(),
  external: z.boolean().meta({
    description: "Whether the deployment is hosted outside Argos.",
  }),
  createdAt: z.string(),
});

export function serializeDeployment(
  deployment: Deployment,
): z.infer<typeof DeploymentSchema> {
  return {
    id: deployment.id,
    branch: deployment.branch,
    commitSha: deployment.commitSha,
    createdAt: deployment.createdAt,
    environment: deployment.environment,
    url: deployment.url,
    external: deployment.external,
    status: deployment.status,
  };
}

/**
 * A deployment as the deployment endpoints return it. Events keep
 * {@link DeploymentSchema}: their stored payloads predate these fields.
 */
export const DeploymentDetailsSchema = DeploymentSchema.extend({
  storybookMcpUrl: z.url().nullable().meta({
    description:
      "The URL of the Storybook MCP the deployment serves, on its most stable host: its custom domain, then its production domain, then its branch URL. Null when the deployment holds no Storybook components manifest.",
  }),
});

/** Serialize a deployment with the aliases that serve it. */
export function serializeDeploymentDetails(
  deployment: Deployment,
  aliases: readonly Pick<DeploymentAlias, "type" | "alias">[],
): z.infer<typeof DeploymentDetailsSchema> {
  return {
    ...serializeDeployment(deployment),
    storybookMcpUrl: getStorybookMcpUrl(deployment, aliases),
  };
}
