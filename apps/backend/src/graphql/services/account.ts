import { TEAM_AUTH_METHODS } from "@argos/schemas/team-auth-method";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { TransactionOrKnex } from "objection";

import type { AuthViewer } from "@/auth/payload";
import {
  Account,
  BuildReview,
  ClosedAccount,
  GithubAccount,
  GitlabUser,
  GoogleUser,
  Subscription,
  Team,
  TeamInvite,
  TeamScimUser,
  TeamUser,
  User,
  UserAccessToken,
  UserAccessTokenScope,
  UserEmail,
  UserPasskey,
  UserSignupAttribution,
} from "@/database/models";
import type { AccountPermission } from "@/database/models/Account";
import type { ClosedAccountReason } from "@/database/models/ClosedAccount";
import { resolveAccountSlug } from "@/database/services/account";
import { getClosedAccountRecord } from "@/database/services/closed-account";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";
import parentLogger from "@/logger";
import { boltApp } from "@/slack/app";
import { uninstallSlackInstallation } from "@/slack/helpers";
import { cancelStripeSubscription } from "@/stripe";

import { badUserInput, forbidden, invalidId, unauthenticated } from "../util";
import { unsafe_deleteProject } from "./project";

const logger = parentLogger.child({ module: "graphql/services/account" });

async function deleteUserAccessTokensByUserId(args: {
  userId: string;
  trx?: TransactionOrKnex;
}) {
  const { userId, trx } = args;
  const tokenIds = await UserAccessToken.query(trx)
    .select("id")
    .where("userId", userId);

  if (tokenIds.length === 0) {
    return;
  }

  const ids = tokenIds.map((token) => token.id);
  await UserAccessTokenScope.query(trx)
    .whereIn("userAccessTokenId", ids)
    .delete();
  await UserAccessToken.query(trx).whereIn("id", ids).delete();
}

async function deleteUserAccessTokenScopesByAccountId(args: {
  accountId: string;
  trx?: TransactionOrKnex;
}) {
  const { accountId, trx } = args;
  await UserAccessTokenScope.query(trx).where("accountId", accountId).delete();
}

/**
 * Get an account by ID, ensuring the user has admin permissions.
 */
export async function getAdminAccount(args: {
  id: string;
  auth: AuthViewer | null;
}): Promise<Account> {
  return getAccountWithPermission({ ...args, permission: "admin" });
}

export async function getAccountWithPermission(args: {
  id: string;
  auth: AuthViewer | null;
  permission: AccountPermission;
}): Promise<Account> {
  if (!isValidPgBigInt(args.id)) {
    throw invalidId();
  }
  if (!args.auth) {
    throw unauthenticated();
  }
  const account = await Account.query().findById(args.id).throwIfNotFound();
  await assertAccountPermission(account, args.auth, args.permission);
  return account;
}

export async function assertAccountPermission(
  account: Account,
  auth: AuthViewer | null,
  permission: AccountPermission,
): Promise<void> {
  const permissions = await account.$getPermissions(auth);
  if (!permissions.includes(permission)) {
    throw forbidden(
      `user does not have the ${permission} permission on the account`,
    );
  }
}

export async function getAccessibleAccounts(args: {
  accountIds: string[];
  userId: string;
  trx?: TransactionOrKnex;
}): Promise<Account[]> {
  const { accountIds, userId, trx } = args;

  if (accountIds.length === 0) {
    throw badUserInput("At least one account is required");
  }

  if (accountIds.some((accountId) => !isValidPgBigInt(accountId))) {
    throw invalidId();
  }

  return Account.query(trx)
    .whereIn("id", accountIds)
    .where((qb) =>
      qb
        .where("userId", userId)
        .orWhereIn(
          "teamId",
          User.relatedQuery("teams").select("teams.id").for(userId),
        ),
    );
}

/**
 * Delete an account the viewer administers.
 */
export async function deleteAccount(args: {
  id: string;
  auth: AuthViewer | null;
}): Promise<void> {
  const account = await getAdminAccount({ id: args.id, auth: args.auth });
  await unsafe_deleteAccount({ account, reason: "requested" });
}

/**
 * Delete an account and all associated projects and subscriptions, keeping
 * the identity record the law requires. Checks no permission.
 */
export async function unsafe_deleteAccount(args: {
  account: Account;
  reason: ClosedAccountReason;
}): Promise<void> {
  const account = await args.account.$fetchGraph(
    "[projects,slackInstallation,githubAccount,user.[emails,gitlabUser,googleUser]]",
  );
  const projects = account.projects;

  const manager = account.$getSubscriptionManager();
  const [subscription, closedAccount] = await Promise.all([
    manager.getActiveSubscription(),
    getClosedAccountRecord({ account, reason: args.reason }),
  ]);

  const { stripeSubscriptionId } = await transaction(async (trx) => {
    await ClosedAccount.query(trx).insert(closedAccount);

    await Promise.all([
      // Remove all projects
      ...projects.map(async (project) => {
        await unsafe_deleteProject({ projectId: project.id, trx });
      }),

      // Uninstall slack installation if it exists
      account.slackInstallation
        ? uninstallSlackInstallation(boltApp, account.slackInstallation, trx)
        : null,

      // Remove all subscriptions linkedto the account
      Subscription.query(trx).where("accountId", account.id).delete(),

      // Remove user access token scopes pointing to this account before deleting it
      deleteUserAccessTokenScopesByAccountId({
        accountId: account.id,
        trx,
      }),
    ]);
    logger.info({ accountId: account.id }, "deleting account row");

    // Delete the account
    await account.$query(trx).delete();
    logger.info({ accountId: account.id }, "account row deleted");

    // Delete the account's associated user or team
    switch (account.type) {
      case "team": {
        const { teamId } = account;
        invariant(teamId, "account.teamId is undefined");

        await Promise.all([
          // Delete all team user relationships
          TeamUser.query(trx).where("teamId", teamId).delete(),

          // Delete all pending team invites
          TeamInvite.query(trx).where("teamId", teamId).delete(),
        ]);

        // Delete the team
        await Team.query(trx).where("id", teamId).delete();

        break;
      }
      case "user": {
        const { userId } = account;
        invariant(account.user, "account.user is undefined");
        invariant(userId, "account.userId is undefined");

        const teams = await Team.query(trx)
          .whereIn(
            "id",
            TeamUser.query(trx).select("teamId").where("userId", userId),
          )
          .withGraphFetched("[owners,account]");

        for (const team of teams) {
          const singleOwner = team.owners.length === 1 ? team.owners[0] : null;
          if (singleOwner && singleOwner.id === userId) {
            throw badUserInput(
              `Cannot delete your account because you are the only owner of team ${team.account.name}. Please transfer ownership to another user or remove your team first.`,
            );
          }
        }

        await Promise.all([
          // Remove user from all of its teams
          TeamUser.query(trx).where("userId", userId).delete(),

          // Unlink the user from the teams that provisioned it through SCIM,
          // or reactivating it there would add the deleted user back.
          TeamScimUser.query(trx).where("userId", userId).delete(),

          // Remove all user access tokens owned by the user
          deleteUserAccessTokensByUserId({ userId, trx }),

          // Remove all user emails
          UserEmail.query(trx).where("userId", userId).delete(),

          // Remove where they came from: its ad click identifiers are
          // personal data. The `users` row is only soft-deleted below.
          UserSignupAttribution.query(trx).where("userId", userId).delete(),

          // Remove all passkeys. The `users` row is only soft-deleted below, so
          // the table's ON DELETE CASCADE never fires — without this the
          // credential stays in the user's authenticator and stays a valid way
          // to sign in to an account that no longer exists.
          UserPasskey.query(trx).where("userId", userId).delete(),

          // Remove user from all its build reviews
          BuildReview.query(trx)
            .where("userId", userId)
            .patch({ userId: null }),

          account.githubAccountId
            ? GithubAccount.query(trx)
                .where("id", account.githubAccountId)
                .patch({
                  accessToken: null,
                  lastLoggedAt: null,
                  emails: null,
                })
            : null,
        ]);
        const resolvedSlug = await resolveAccountSlug(
          `deleted-user-${userId}`,
          0,
          trx,
        );

        await Promise.all([
          User.query(trx).where("id", userId).patch({
            deletedAt: new Date().toISOString(),
            gitlabUserId: null,
            googleUserId: null,
            email: null,
          }),
          Account.query(trx).where("userId", userId).patch({
            stripeCustomerId: null,
            githubAccountId: null,
            name: "Deleted user",
            slug: resolvedSlug,
            gitlabAccessToken: null,
            gitlabBaseUrl: null,
          }),
        ]);

        await Promise.all([
          account.user.gitlabUserId
            ? GitlabUser.query(trx)
                .where("id", account.user.gitlabUserId)
                .delete()
            : null,

          account.user.googleUserId
            ? GoogleUser.query(trx)
                .where("id", account.user.googleUserId)
                .delete()
            : null,
        ]);

        break;
      }
      default:
        assertNever(account.type);
    }

    return { stripeSubscriptionId: subscription?.stripeSubscriptionId ?? null };
  });

  // Cancel the stripe subscription if it exists
  if (stripeSubscriptionId) {
    await cancelStripeSubscription(stripeSubscriptionId);
  }
}

/**
 * Throw when `auth` is a member kept out of the team `account` by its required
 * sign-in method, naming the method and the team. For entry points that found
 * nothing to show, so the member is prompted to sign in instead of being told
 * it does not exist. The team is not always the one the page shows.
 */
export async function assertTeamAuthMethodSatisfied(
  account: Account,
  auth: AuthViewer | null,
): Promise<void> {
  if (!account.teamId || !auth) {
    return;
  }
  const access = await Team.getAccess(account.teamId, auth);
  if (access.type === "auth_method_required") {
    const { requirement, requiredCode } = TEAM_AUTH_METHODS[access.authMethod];
    throw forbidden(
      `This team requires sign-in with ${requirement}. Sign in with it to access the team.`,
      { argosErrorCode: requiredCode, accountSlug: account.slug },
    );
  }
}
