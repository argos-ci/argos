import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";

import { ARGOS_ACTOR } from "@/audit-log/record";
import { transaction } from "@/database";
import { ProjectToken, UserAccessToken } from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import {
  getProjectTokenProjects,
  revokeProjectTokens,
} from "@/database/services/project-token";
import logger from "@/logger";
import {
  createNotificationWorkflow,
  type NotificationInput,
} from "@/notification";
import { notificationWorkflowJob } from "@/notification/workflow-job";

const REVOKE_DELAY_DAYS = 7;

/**
 * Where an API key was found in public and when Argos revokes it, or null for
 * a key nobody reported.
 */
export function getApiKeyExposure(
  token: Pick<ProjectToken | UserAccessToken, "exposedAt" | "exposureUrl">,
): { url: string; revokeAt: Date } | null {
  if (!token.exposedAt) {
    return null;
  }
  invariant(token.exposureUrl, "An exposed API key has no exposure URL");
  return {
    url: token.exposureUrl,
    revokeAt: addDays(new Date(token.exposedAt), REVOKE_DELAY_DAYS),
  };
}

/**
 * Mark a key exposed and write its notification in one transaction: only the
 * delivery whose `markExposed` updates the row notifies, so a retried or
 * concurrent one sends nothing.
 */
async function markExposedAndNotify(args: {
  markExposed: (trx: TransactionOrKnex) => Promise<unknown[]>;
  notification: NotificationInput<
    "project_token_exposed" | "user_access_token_exposed"
  >;
}): Promise<void> {
  const { markExposed, notification } = args;
  const workflow = await transaction(async (trx) => {
    const exposed = await markExposed(trx);
    if (exposed.length === 0 || notification.recipients.length === 0) {
      return null;
    }
    return createNotificationWorkflow(notification, trx);
  });
  if (workflow) {
    await notificationWorkflowJob.push(workflow.id);
  }
}

/**
 * Record that an API key was found at `url`, where anyone can read it, and
 * email its owners that Argos revokes it in a week. A key reported before,
 * expired, revoked or not issued by Argos is left alone.
 */
export async function reportExposedApiKey(input: {
  token: string;
  url: string;
  now: Date;
}): Promise<void> {
  const tokenHash = hashToken(input.token);
  const now = input.now.toISOString();
  const exposure = { exposedAt: now, exposureUrl: input.url };
  const revokeAt = addDays(input.now, REVOKE_DELAY_DAYS).toISOString();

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
    await markExposedAndNotify({
      markExposed: async (trx) =>
        UserAccessToken.query(trx)
          .patch(exposure)
          .where("id", token.id)
          .whereNull("exposedAt")
          .returning("id"),
      notification: {
        type: "user_access_token_exposed",
        data: {
          accountSlug: token.user.account.slug,
          tokenName: token.name,
          url: input.url,
          revokeAt,
        },
        recipients: [token.userId],
      },
    });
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
  await markExposedAndNotify({
    markExposed: async (trx) =>
      ProjectToken.query(trx)
        .patch(exposure)
        .where("id", projectToken.id)
        .whereNull("exposedAt")
        .returning("id"),
    notification: {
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
  });
}

/**
 * Revoke the API keys reported exposed more than a week ago that their owners
 * have not revoked themselves.
 */
export async function revokeExposedApiKeys(now: Date): Promise<void> {
  const exposedBefore = addDays(now, -REVOKE_DELAY_DAYS).toISOString();
  const revoked = await transaction(async (trx) => {
    const projectTokens = await ProjectToken.query(trx)
      .select("id")
      .where("exposedAt", "<=", exposedBefore);
    const projectTokenCount = await revokeProjectTokens({
      ids: projectTokens.map((projectToken) => projectToken.id),
      actor: ARGOS_ACTOR,
      trx,
    });
    const userAccessTokens = await UserAccessToken.query(trx)
      .delete()
      .where("exposedAt", "<=", exposedBefore)
      .returning("id");
    return projectTokenCount + userAccessTokens.length;
  });
  if (revoked > 0) {
    logger.info({ revoked }, "Revoked exposed API keys");
  }
}
