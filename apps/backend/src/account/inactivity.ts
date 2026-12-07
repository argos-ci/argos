import { addDays, addMonths } from "@argos/util/date";

import { ARGOS_ACTOR } from "@/audit-log/record";
import { knex } from "@/database";
import {
  Account,
  FREE_PLAN_NAME,
  getTeamUserLevelsWithPermission,
  RUNNING_SUBSCRIPTION_STATUSES,
} from "@/database/models";
import { unsafe_deleteAccount } from "@/graphql/services/account";
import parentLogger from "@/logger";
import { sendNotification } from "@/notification";

const logger = parentLogger.child({ module: "account/inactivity" });

/** The CNIL deems 2 years without any action proportionate. */
const INACTIVITY_MONTHS = 24;

/** How long the owners have to act between the warning and the deletion. */
const NOTICE_DAYS = 30;

/**
 * Accounts handled per run. Caps the emails and deletions of the first runs,
 * which find every account left inactive before this job existed.
 */
const BATCH_SIZE = 50;

/**
 * The accounts to warn, and those whose notice is over, from the last activity
 * of each. A running paid contract counts as activity now. A team takes the
 * activity of its members, and a user the activity of the teams it owns, so a
 * team in use keeps its owners. Teams come first: a user owning one is only
 * deleted after it.
 *
 * Sign-ins are recorded since December 2024 and sessions since June 2026,
 * which covers the 2 years.
 */
const INACTIVE_ACCOUNTS = `
  WITH user_activity AS (
    SELECT
      u.id AS "userId",
      GREATEST(
        u."createdAt",
        gh."lastLoggedAt",
        gl."lastLoggedAt",
        gg."lastLoggedAt",
        s."lastSeenAt",
        t."lastUsedAt",
        o."lastUsedAt"
      ) AS "lastActiveAt"
    FROM users u
    LEFT JOIN accounts a ON a."userId" = u.id
    LEFT JOIN github_accounts gh ON gh.id = a."githubAccountId"
    LEFT JOIN gitlab_users gl ON gl.id = u."gitlabUserId"
    LEFT JOIN google_users gg ON gg.id = u."googleUserId"
    LEFT JOIN (
      SELECT "userId", max("lastSeenAt") AS "lastSeenAt"
      FROM user_sessions GROUP BY "userId"
    ) s ON s."userId" = u.id
    LEFT JOIN (
      SELECT "userId", max("lastUsedAt") AS "lastUsedAt"
      FROM user_access_tokens GROUP BY "userId"
    ) t ON t."userId" = u.id
    LEFT JOIN (
      SELECT "userId", max("lastUsedAt") AS "lastUsedAt"
      FROM oauth_grants GROUP BY "userId"
    ) o ON o."userId" = u.id
    WHERE u."deletedAt" IS NULL AND u.type = 'user'
  ),
  account_activity AS (
    SELECT
      a.id AS "accountId",
      a."userId",
      a."teamId",
      -- A recent account cannot qualify, so it skips the lookups below.
      CASE
        WHEN a."createdAt" >= :warnBefore THEN a."createdAt"
        WHEN a."forcedPlanId" IS NOT NULL OR EXISTS (
          SELECT 1
          FROM subscriptions s
          JOIN plans pl ON pl.id = s."planId"
          WHERE s."accountId" = a.id
            AND pl.name <> :freePlanName
            AND s.status = ANY(:runningStatuses)
            AND s."startDate" < :now
            AND (s."endDate" IS NULL OR s."endDate" >= :now)
        ) THEN CAST(:now AS timestamptz)
        ELSE GREATEST(
          a."createdAt",
          (
            SELECT max(pt."lastUsedAt")
            FROM project_tokens pt
            WHERE pt."accountId" = a.id
          ),
          (
            SELECT max(GREATEST(
              (SELECT max(b."createdAt") FROM builds b WHERE b."projectId" = p.id),
              (SELECT max(d."createdAt") FROM deployments d WHERE d."projectId" = p.id)
            ))
            FROM projects p
            WHERE p."accountId" = a.id
          )
        )
      END AS "lastActiveAt"
    FROM accounts a
    WHERE a."deletedAt" IS NULL
  ),
  team_activity AS (
    SELECT
      aa."accountId",
      aa."teamId",
      GREATEST(aa."lastActiveAt", m."lastActiveAt", sc."lastUsedAt") AS "lastActiveAt"
    FROM account_activity aa
    LEFT JOIN (
      SELECT tu."teamId", max(ua."lastActiveAt") AS "lastActiveAt"
      FROM team_users tu
      JOIN user_activity ua ON ua."userId" = tu."userId"
      GROUP BY tu."teamId"
    ) m ON m."teamId" = aa."teamId"
    LEFT JOIN team_scim_tokens sc ON sc."teamId" = aa."teamId"
    WHERE aa."teamId" IS NOT NULL
  ),
  activity AS (
    SELECT "accountId", "lastActiveAt" FROM team_activity
    UNION ALL
    SELECT
      aa."accountId",
      GREATEST(aa."lastActiveAt", ua."lastActiveAt", ot."lastActiveAt")
    FROM account_activity aa
    JOIN user_activity ua ON ua."userId" = aa."userId"
    LEFT JOIN (
      SELECT tu."userId", max(ta."lastActiveAt") AS "lastActiveAt"
      FROM team_users tu
      JOIN team_activity ta ON ta."teamId" = tu."teamId"
      WHERE tu."userLevel" = ANY(:ownerLevels)
      GROUP BY tu."userId"
    ) ot ON ot."userId" = aa."userId"
  ),
  candidates AS (
    SELECT
      a.id,
      a."teamId",
      a."inactivityWarnedAt",
      act."lastActiveAt",
      (
        a."inactivityWarnedAt" IS NULL
        OR a."inactivityWarnedAt" < act."lastActiveAt"
      ) AS warn
    FROM accounts a
    JOIN activity act ON act."accountId" = a.id
    WHERE act."lastActiveAt" < :warnBefore
  )
  SELECT id, "inactivityWarnedAt", warn
  FROM candidates
  WHERE warn
    OR (
      "inactivityWarnedAt" <= :noticeOverBefore
      AND "lastActiveAt" < :inactiveSince
    )
  ORDER BY "teamId" IS NULL, "lastActiveAt"
  LIMIT :limit
`;

type InactiveAccount = {
  id: string;
  inactivityWarnedAt: Date | null;
  /** False once a warning sent after the last activity has run its notice. */
  warn: boolean;
};

async function getInactiveAccounts(now: Date): Promise<InactiveAccount[]> {
  const inactiveSince = addMonths(now, -INACTIVITY_MONTHS);
  const result = await knex.raw<{ rows: InactiveAccount[] }>(
    INACTIVE_ACCOUNTS,
    {
      now: now.toISOString(),
      warnBefore: addDays(inactiveSince, NOTICE_DAYS).toISOString(),
      inactiveSince: inactiveSince.toISOString(),
      noticeOverBefore: addDays(now, -NOTICE_DAYS).toISOString(),
      freePlanName: FREE_PLAN_NAME,
      runningStatuses: RUNNING_SUBSCRIPTION_STATUSES,
      ownerLevels: getTeamUserLevelsWithPermission("admin"),
      limit: BATCH_SIZE,
    },
  );
  return result.rows;
}

/**
 * Warn the owners of the accounts nobody used in almost 2 years, and delete
 * those still unused once the notice is over (GDPR art. 5(1)(e)).
 */
export async function processInactiveAccounts(now: Date) {
  const accounts = await getInactiveAccounts(now);
  for (const account of accounts) {
    try {
      if (account.warn) {
        await warnInactiveAccount(account, now);
      } else {
        await deleteInactiveAccount(account.id);
      }
    } catch (error) {
      logger.error(
        { error, accountId: account.id },
        "Failed to process an inactive account",
      );
    }
  }
}

async function warnInactiveAccount(
  { id, inactivityWarnedAt }: InactiveAccount,
  now: Date,
) {
  // Only the run that moves the warning date sends: a concurrent one updates
  // nothing.
  const [account] = await Account.query()
    .patch({ inactivityWarnedAt: now.toISOString() })
    .where("id", id)
    .whereRaw(`"inactivityWarnedAt" IS NOT DISTINCT FROM ?`, [
      inactivityWarnedAt,
    ])
    .returning("*");
  if (!account) {
    return;
  }

  try {
    const recipients = await account.$getOwnerIds();
    // An account nobody can be told about is still deleted after the notice.
    if (recipients.length === 0) {
      return;
    }
    await sendNotification({
      type: "account_inactivity",
      data: {
        accountType: account.type,
        accountSlug: account.slug,
        accountName: account.name,
        deleteAt: addDays(now, NOTICE_DAYS).toISOString(),
      },
      recipients,
    });
  } catch (error) {
    // Released so the next run warns again, and the notice starts over.
    await Account.query()
      .findById(id)
      .patch({ inactivityWarnedAt: inactivityWarnedAt?.toISOString() ?? null });
    throw error;
  }
}

async function deleteInactiveAccount(id: string) {
  const account = await Account.query().findById(id).throwIfNotFound();
  await unsafe_deleteAccount({
    account,
    reason: "inactive",
    actor: ARGOS_ACTOR,
  });
  logger.info({ accountId: id }, "Inactive account deleted");
}
