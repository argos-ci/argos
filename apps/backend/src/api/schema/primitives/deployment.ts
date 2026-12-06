import {
  DeploymentEnvironmentSchema,
  DeploymentStatusSchema,
} from "@argos/schemas/deployment";
import { z } from "zod";

import type { Deployment } from "@/database/models";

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
