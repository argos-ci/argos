import { invariant } from "@argos/util/invariant";

import { ARGOS_ACTOR, recordAuditTrails } from "@/audit-log/record";
import { transaction } from "@/database";
import { ProjectToken, UserAccessToken } from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { getProjectTokenProjects } from "@/database/services/project-token";
import logger from "@/logger";
import { createNotificationWorkflow } from "@/notification";
import { notificationWorkflowJob } from "@/notification/workflow-job";

/**
 * How long the owners of an exposed API key have to replace it before Argos
 * revokes it.
 */
const REVOKE_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

type ApiKeyExposure = {
  url: string;
  exposedAt: Date;
  revokeAt: Date;
};

function getRevokeAt(exposedAt: Date): Date {
  return new Date(exposedAt.getTime() + REVOKE_DELAY_MS);
}

/**
 * Where an API key was found in public and when Argos revokes it, or null for
 * a key nobody reported.
 */
export function getApiKeyExposure(
  token: Pick<ProjectToken | UserAccessToken, "exposedAt" | "exposureUrl">,
): ApiKeyExposure | null {
  if (!token.exposedAt) {
    return null;
  }
  invariant(token.exposureUrl, "An exposed API key has no exposure URL");
  const exposedAt = new Date(token.exposedAt);
  return {
    url: token.exposureUrl,
    exposedAt,
    revokeAt: getRevokeAt(exposedAt),
  };
}

/**
 * Record that an API key was found at `url`, where anyone can read it, and
 * email its owners that Argos revokes it in a week. A key reported before,
 * expired, revoked or not issued by Argos is left alone, so a report delivered
 * twice notifies once.
 */
export async function reportExposedApiKey(input: {
  token: string;
  url: string;
  now: Date;
}): Promise<void> {
  const tokenHash = hashToken(input.token);
  const now = input.now.toISOString();
  const exposure = { exposedAt: now, exposureUrl: input.url };
  const revokeAt = getRevokeAt(input.now).toISOString();

  if (UserAccessToken.isValidUserAccessToken(input.token)) {
    const token = await UserAccessToken.query()
      .findOne({ token: tokenHash })
      .whereNull("exposedAt")
      .where((query) =>
        query.whereNull("expireAt").orWhere("expireAt", ">", now),
      )
      .withGraphFetched("user.account");
    if (!token) {
      return;
    }
    const workflow = await transaction(async (trx) => {
      const [exposed] = await UserAccessToken.query(trx)
        .patch(exposure)
        .where("id", token.id)
        .whereNull("exposedAt")
        .returning("id");
      if (!exposed) {
        return null;
      }
      return createNotificationWorkflow(
        {
          type: "user_access_token_exposed",
          data: {
            accountSlug: token.user.account.slug,
            tokenName: token.name,
            url: input.url,
            revokeAt,
          },
          recipients: [token.userId],
        },
        trx,
      );
    });
    if (workflow) {
      await notificationWorkflowJob.push(workflow.id);
    }
    return;
  }

  const projectToken = await ProjectToken.query()
    .findOne({ token: tokenHash })
    .whereNull("exposedAt")
    .where((query) => query.whereNull("expireAt").orWhere("expireAt", ">", now))
    .withGraphFetched("account");
  if (!projectToken) {
    return;
  }
  const { account } = projectToken;
  const [recipients, projects] = await Promise.all([
    account.$getOwnerIds(),
    getProjectTokenProjects(projectToken),
  ]);
  const workflow = await transaction(async (trx) => {
    const [exposed] = await ProjectToken.query(trx)
      .patch(exposure)
      .where("id", projectToken.id)
      .whereNull("exposedAt")
      .returning("id");
    if (!exposed || recipients.length === 0) {
      return null;
    }
    return createNotificationWorkflow(
      {
        type: "project_token_exposed",
        data: {
          accountSlug: account.slug,
          tokenName: projectToken.name,
          projectNames: projects.map((project) => project.name),
          url: input.url,
          revokeAt,
        },
        recipients,
      },
      trx,
    );
  });
  if (workflow) {
    await notificationWorkflowJob.push(workflow.id);
  }
}

/**
 * Revoke the API keys reported exposed more than a week ago that their owners
 * have not revoked themselves.
 */
export async function revokeExposedApiKeys(now: Date): Promise<void> {
  const exposedBefore = new Date(now.getTime() - REVOKE_DELAY_MS).toISOString();
  const revoked = await transaction(async (trx) => {
    const projectTokens = await ProjectToken.query(trx)
      .delete()
      .where("exposedAt", "<=", exposedBefore)
      .returning(["id", "name", "accountId"]);
    const userAccessTokens = await UserAccessToken.query(trx)
      .delete()
      .where("exposedAt", "<=", exposedBefore)
      .returning("id");
    await recordAuditTrails({
      trx,
      actor: ARGOS_ACTOR,
      entries: projectTokens.map((projectToken) => ({
        action: "project_token.revoked",
        accountId: projectToken.accountId,
        data: { name: projectToken.name },
      })),
    });
    return projectTokens.length + userAccessTokens.length;
  });
  if (revoked > 0) {
    logger.info({ revoked }, "Revoked exposed API keys");
  }
}
