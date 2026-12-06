import { DeploymentEnvironment, DeploymentStatus } from "@/gql/graphql";

import type { UIColor } from "./colors";

export const deploymentEnvironmentLabels: Record<
  DeploymentEnvironment,
  string
> = {
  [DeploymentEnvironment.Preview]: "Preview",
  [DeploymentEnvironment.Production]: "Production",
};

export const deploymentStatusDescriptors: Record<
  DeploymentStatus,
  { label: string; color: UIColor }
> = {
  [DeploymentStatus.Ready]: { label: "Ready", color: "success" },
  [DeploymentStatus.Pending]: { label: "Pending", color: "pending" },
  [DeploymentStatus.Error]: { label: "Error", color: "danger" },
};
