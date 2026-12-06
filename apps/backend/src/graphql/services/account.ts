import { TEAM_AUTH_METHODS } from "@argos/schemas/team-auth-method";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex, WithGraphModel } from "objection";

import { recordAuditTrail, type AuditActor } from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import {
  Account,
  BuildReview,
  ClosedAccount,
  DiscordWebhook,
  GithubAccount,
  GitlabUser,
  GoogleUser,
  MsTeamsWebhook,
  OAuthGrantAccount,
  ProjectToken,
  Subscription,
  Team,
  TeamDomain,
  TeamInvite,
  TeamSamlConfig,
  TeamScimToken,
  TeamScimUser,
  TeamUser,
  User,
  UserAccessToken,
  UserAccessTokenScope,
  UserEmail,
  UserPasskey,
  UserSignupAttribution,
  Webhook,
} from "@/database/models";
import type { AccountPermission } from "@/database/models/Account";
import type { ClosedAccountReason } from "@/database/models/ClosedAccount";
import { resolveAccountSlug } from "@/database/services/account";
import { getClosedAccountRecord } from "@/database/services/closed-account";
import { recordMembershipsEnded } from "@/database/services/team-member";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { boltApp } from "@/slack/app";
import { uninstallSlackInstallation } from "@/slack/helpers";
import { deletePublicFile } from "@/storage/public-files";
import { cancelStripeSubscription } from "@/stripe";

import { badUserInput, forbidden, invalidId, unauthenticated } from "../util";
import {
  dropReleasedDomains,
  stampProjectDeleted,
  type ReleasedDomains,
} from "./project";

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
  invariant(args.auth, "An anonymous viewer got admin access to an account");
  await unsafe_deleteAccount({
    account,
    reason: "requested",
    actor: args.auth,
  });
}

/**
 * Delete an account, by `actor` or by Argos, keeping the identity record the
 * law requires. Checks no permission.
 *
 * What grants access or reaches out goes at once: memberships, tokens,
 * webhooks, integrations and the subscription. The projects are stamped
 * deleted, and `purgeDeletedProjects` removes them, then the account row,
 * which they hold until then.
 */
export async function unsafe_deleteAccount(args: {
  account: Account;
  reason: ClosedAccountReason;
  actor: AuditActor;
}): Promise<void> {
  const account = await args.account.$fetchGraph(
    "[projects,slackInstallation,githubAccount,user.[emails,gitlabUser,googleUser]]",
  );

  const manager = account.$getSubscriptionManager();
  const [subscription, closedAccount] = await Promise.all([
    manager.getActiveSubscription(),
    getClosedAccountRecord({ account, reason: args.reason }),
  ]);

  const released = await transaction(async (trx) => {
    // The stamp is the gate, as when deleting a project: of two concurrent
    // deletions, the second updates nothing and stops here.
    const stamped = await Account.query(trx)
      .findById(account.id)
      .whereNull("deletedAt")
      .patch({ deletedAt: new Date().toISOString() });
    if (stamped === 0) {
      return null;
    }

    if (account.userId) {
      await assertNotSoleTeamOwner(account.userId, trx);
    }

    await ClosedAccount.query(trx).insert(closedAccount);

    const releasedDomains: ReleasedDomains[] = [];
    for (const project of account.projects) {
      const domains = await stampProjectDeleted({
        project,
        actor: args.actor,
        trx,
      });
      if (domains) {
        releasedDomains.push(domains);
      }
    }

    if (account.slackInstallation) {
      await uninstallSlackInstallation(boltApp, account.slackInstallation, trx);
    }
    // The account row outlives this transaction, so what cascades from it
    // goes here.
    const { id: accountId } = account;
    await Subscription.query(trx).where({ accountId }).delete();
    await UserAccessTokenScope.query(trx).where({ accountId }).delete();
    await ProjectToken.query(trx).where({ accountId }).delete();
    await Webhook.query(trx).where({ accountId }).delete();
    await DiscordWebhook.query(trx).where({ accountId }).delete();
    await MsTeamsWebhook.query(trx).where({ accountId }).delete();
    await OAuthGrantAccount.query(trx).where({ accountId }).delete();
    await TeamSamlConfig.query(trx).where({ accountId }).delete();

    switch (account.type) {
      case "team": {
        invariant(account.teamId, "A team account has no team");
        await closeTeam(account.teamId, trx);
        await recordAuditTrail({
          trx,
          actor: args.actor,
          action: "team.deleted",
          accountId: account.id,
        });
        break;
      }
      case "user": {
        await closeUser(account, args.actor, trx);
        break;
      }
      default:
        assertNever(account.type);
    }

    const ownerId = account.teamId ?? account.userId;
    await Account.query(trx)
      .findById(account.id)
      .patch({
        name: account.type === "team" ? "Deleted team" : "Deleted user",
        slug: await resolveAccountSlug(
          `deleted-${account.type}-${ownerId}`,
          0,
          trx,
        ),
        stripeCustomerId: null,
        githubAccountId: null,
        githubLightInstallationId: null,
        originInstallationId: null,
        gitlabAccessToken: null,
        gitlabBaseUrl: null,
        avatarKey: null,
      });

    return releasedDomains;
  });

  if (!released) {
    return;
  }

  await Promise.all([
    subscription?.stripeSubscriptionId
      ? cancelStripeSubscription(subscription.stripeSubscriptionId)
      : null,
    ...released.map(dropReleasedDomains),
    account.avatarKey ? deletePublicFile(account.avatarKey) : null,
  ]);
}

/**
 * A team needs an owner, so its last one cannot leave by deleting their
 * account.
 */
async function assertNotSoleTeamOwner(
  userId: string,
  trx: TransactionOrKnex,
): Promise<void> {
  const teams = await Team.query(trx)
    .whereIn("id", TeamUser.query(trx).select("teamId").where("userId", userId))
    .withGraphFetched("[owners,account]");

  for (const team of teams) {
    const singleOwner = team.owners.length === 1 ? team.owners[0] : null;
    if (singleOwner && singleOwner.id === userId) {
      throw badUserInput(
        `You are the only owner of the team ${team.account.name}. Transfer its ownership or delete it, then delete your account.`,
      );
    }
  }
}

/** The team row stays until the purge, so what cascades from it goes here. */
async function closeTeam(teamId: string, trx: TransactionOrKnex) {
  await TeamUser.query(trx).where({ teamId }).delete();
  await TeamInvite.query(trx).where({ teamId }).delete();
  await TeamDomain.query(trx).where({ teamId }).delete();
  await TeamScimToken.query(trx).where({ teamId }).delete();
  await TeamScimUser.query(trx).where({ teamId }).delete();
  await Team.query(trx)
    .findById(teamId)
    .patch({ ssoGithubAccountId: null, inviteSecret: null });
}

async function closeUser(
  account: WithGraphModel<
    Account,
    "[githubAccount,user.[gitlabUser,googleUser]]"
  >,
  actor: AuditActor,
  trx: TransactionOrKnex,
) {
  const { user } = account;
  invariant(user, "A user account has no user");
  const userId = user.id;

  const memberships = await TeamUser.query(trx)
    .where("userId", userId)
    .delete()
    .returning("teamId");
  await recordMembershipsEnded({
    trx,
    actor,
    memberships: memberships.map(({ teamId }) => ({ teamId, userId })),
  });

  // Unlink the user from the teams that provisioned it through SCIM, or
  // reactivating it there would add the deleted user back.
  await TeamScimUser.query(trx).where("userId", userId).delete();

  await deleteUserAccessTokensByUserId({ userId, trx });
  await UserEmail.query(trx).where("userId", userId).delete();

  // Its ad click identifiers are personal data, and the `users` row is only
  // soft-deleted below.
  await UserSignupAttribution.query(trx).where("userId", userId).delete();

  // The `users` row is only soft-deleted below, so the table's ON DELETE
  // CASCADE never fires: without this the passkey stays a valid way to sign in
  // to an account that no longer exists.
  await UserPasskey.query(trx).where("userId", userId).delete();

  await BuildReview.query(trx).where("userId", userId).patch({ userId: null });

  if (account.githubAccount) {
    await GithubAccount.query(trx)
      .findById(account.githubAccount.id)
      .patch({ accessToken: null, lastLoggedAt: null, emails: null });
  }

  await User.query(trx).findById(userId).patch({
    deletedAt: new Date().toISOString(),
    gitlabUserId: null,
    googleUserId: null,
    email: null,
  });

  if (user.gitlabUser) {
    await GitlabUser.query(trx).deleteById(user.gitlabUser.id);
  }
  if (user.googleUser) {
    await GoogleUser.query(trx).deleteById(user.googleUser.id);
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
