import type { Deployment, DeploymentAlias } from "@/database/models";
import {
  checkIsCustomDomainAlias,
  getDeploymentAliasUrl,
} from "@/deployment/url";
import { getStorybookMcpResourceUrl } from "@/oauth/metadata";

/**
 * The URL of the Storybook MCP a deployment serves, on the most stable host
 * serving it: its custom domain, then its internal production domain, then
 * its branch URL. An agent keeps using it as production or the branch moves
 * on. `null` when the deployment holds no components manifest.
 */
export function getStorybookMcpUrl(
  deployment: Pick<Deployment, "storybookManifest" | "url">,
  aliases: readonly Pick<DeploymentAlias, "type" | "alias">[],
): string | null {
  if (!deployment.storybookManifest) {
    return null;
  }
  const alias =
    aliases.find(checkIsCustomDomainAlias) ??
    aliases.find((alias) => alias.type === "domain") ??
    aliases.find((alias) => alias.type === "branch");
  const { hostname } = new URL(
    alias ? getDeploymentAliasUrl(alias) : deployment.url,
  );
  return getStorybookMcpResourceUrl(hostname);
}
