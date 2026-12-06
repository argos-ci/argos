import { resolveDeploymentByDomain } from "@/deployment/resolve";

import {
  getApiResourceUrl,
  getMcpResourceUrl,
  normalizeResource,
  parseStorybookMcpResource,
} from "./metadata";

/**
 * Whether the Authorization Server issues tokens for a resource identifier
 * (RFC 8707 audience): the REST API, the Argos MCP, or the Storybook MCP of a
 * host a deployment answers on.
 *
 * Kept out of `metadata.ts`, which most of the API imports: resolving a host
 * loads the models, and loading them from there closes an import cycle.
 */
export async function checkIsKnownResource(resource: string): Promise<boolean> {
  if (
    [getApiResourceUrl(), getMcpResourceUrl()].includes(
      normalizeResource(resource),
    )
  ) {
    return true;
  }
  const host = parseStorybookMcpResource(resource);
  return host !== null && (await resolveDeploymentByDomain(host)) !== null;
}
