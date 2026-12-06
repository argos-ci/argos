import type {
  DeploymentEnvironment,
  DeploymentStatus,
} from "@argos/schemas/deployment";

import { Deployment } from "@/database/models";
import { escapeLikePattern } from "@/database/util/like";
import { getCommitShaPrefix } from "@/util/validation";

type DeploymentFilters = {
  environment?: DeploymentEnvironment | null | undefined;
  status?: DeploymentStatus | null | undefined;
  external?: boolean | null | undefined;
  branch?: string | null | undefined;
  commitSha?: string | null | undefined;
  search?: string | null | undefined;
};

/** A project's deployments matching the filters, most recent first. */
export function queryDeployments(input: {
  projectId: string;
  filters: DeploymentFilters;
}) {
  const { projectId, filters } = input;
  const query = Deployment.query()
    .where("projectId", projectId)
    .orderBy([
      { column: "createdAt", order: "desc" },
      { column: "id", order: "desc" },
    ]);

  if (filters.environment) {
    query.where("environment", filters.environment);
  }

  if (filters.status) {
    query.where("status", filters.status);
  }

  if (filters.external === true) {
    query.whereNotNull("externalUrl");
  } else if (filters.external === false) {
    query.whereNull("externalUrl");
  }

  if (filters.branch) {
    query.where("branch", filters.branch);
  }

  if (filters.commitSha) {
    query.where("commitSha", filters.commitSha);
  }

  const search = filters.search?.trim();
  if (search) {
    const sha = getCommitShaPrefix(search);
    query.where((qb) => {
      qb.where("branch", "ilike", `%${escapeLikePattern(search)}%`);
      if (sha) {
        qb.orWhere("commitSha", "like", `${sha}%`);
      }
    });
  }

  return query;
}
