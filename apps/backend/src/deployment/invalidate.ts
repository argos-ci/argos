import pRetry from "p-retry";
import { z } from "zod";

import config from "@/config";
import { DeploymentAlias } from "@/database/models";
import logger from "@/logger";

const CloudflarePurgeResponseSchema = z.object({
  success: z.literal(true),
});

function getDeploymentDomainCandidates(aliasOrDomain: string): string[] {
  const value = aliasOrDomain.trim().toLowerCase();
  const baseDomain = config.get("deployments.baseDomain").toLowerCase();
  const suffix = `.${baseDomain}`;
  const candidates = new Set<string>([value]);

  if (value.endsWith(suffix)) {
    const alias = value.slice(0, -suffix.length);
    if (alias) {
      candidates.add(alias);
    }
  } else {
    candidates.add(`${value}.${baseDomain}`);
  }

  return Array.from(candidates);
}

function getResolveDeploymentDomainUrls(aliasOrDomain: string): string[] {
  const apiBaseUrl = config.get("api.baseUrl");
  return getDeploymentDomainCandidates(aliasOrDomain).map(
    (candidate) =>
      `${apiBaseUrl}/v2/deployments/resolve/${encodeURIComponent(candidate)}`,
  );
}

/**
 * Get the alias of a deployment in production.
 */
async function getProductionDeploymentAlias(
  projectId: string,
): Promise<string | null> {
  const latestProductionAlias = await DeploymentAlias.query()
    .joinRelated("deployment")
    .where("deployment.projectId", projectId)
    .where("deployment.environment", "production")
    .where("type", "domain")
    .orderBy("deployment.createdAt", "desc")
    .first();

  return latestProductionAlias?.alias ?? null;
}

/**
 * Invalidate deployment-domain resolution responses cached by Cloudflare.
 *
 * Best effort: the edge cache expires on its own within minutes, and callers
 * purge after their change is committed, so a failure is reported and never
 * thrown.
 */
export async function invalidateDeploymentCache(alias: string): Promise<void> {
  // Callers wait for the purge: the deadline covers all the attempts.
  const signal = AbortSignal.timeout(5_000);
  await pRetry(() => purgeDeploymentCache(alias, signal), {
    // Any failure, 401 included: Cloudflare has rejected a working token before.
    retries: 2,
    minTimeout: 250,
    signal,
  }).catch((error: unknown) => {
    logger.error({ error, alias }, "Failed to purge the deployment cache");
  });
}

/**
 * No-ops when Cloudflare credentials are not configured, which keeps local
 * development and unconfigured environments working.
 */
async function purgeDeploymentCache(
  alias: string,
  signal: AbortSignal,
): Promise<void> {
  const zoneId = config.get("deployments.cloudflare.zoneId");
  const apiToken = config.get("deployments.cloudflare.apiToken");

  if (!zoneId || !apiToken) {
    return;
  }

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        files: getResolveDeploymentDomainUrls(alias),
      }),
      signal,
    },
  );

  const result: unknown = await response.json().catch(() => null);
  if (!CloudflarePurgeResponseSchema.safeParse(result).success) {
    throw new Error(
      `Cloudflare purge failed with status ${response.status} for alias "${alias}": ${JSON.stringify(result)}`,
    );
  }
}

/**
 * Invalidates the deployment cache for a project.
 * We invalidate only the production domain; others will expire from cache at
 * some point.
 */
export async function invalidateProjectDeploymentCache(
  projectId: string,
): Promise<void> {
  const alias = await getProductionDeploymentAlias(projectId);

  if (alias) {
    await invalidateDeploymentCache(alias);
  }
}
