import { invariant } from "@argos/util/invariant";

import { recordAuditTrail, toAuditAccountRef } from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import { revokeGrant } from "@/oauth/tokens";
import { boom } from "@/util/error";

import type { Account } from "../models/Account";
import { OAuthGrant } from "../models/OAuthGrant";
import { OAuthGrantAccount } from "../models/OAuthGrantAccount";
import { TeamUser } from "../models/TeamUser";
import { UserAccessToken } from "../models/UserAccessToken";
import { UserAccessTokenScope } from "../models/UserAccessTokenScope";
import { transaction } from "../transaction";
import { isValidPgBigInt } from "../util/biginteger";
import { assertTeamAdmin } from "./team-member";

/** A team, by both ids its credentials' rows use. */
type TeamRef = { accountId: string; teamId: string };

/**
 * Rows owned by a current member of the team: the rule `resolveTokenScope`
 * applies on every request, so a former member's credential reaches the team
 * no more even though the team stays in its scope.
 */
function queryOwnerIsMember(teamId: string, userIdColumn: string) {
  return TeamUser.query()
    .whereColumn("team_users.userId", userIdColumn)
    .where("team_users.teamId", teamId);
}

/**
 * The personal access tokens of the team's members that have the team in
 * their scope, newest first. Callers check the viewer administers the team.
 */
export function listTeamMemberAccessTokens(team: TeamRef) {
  return UserAccessToken.query()
    .whereExists(
      UserAccessTokenScope.query()
        .whereColumn(
          "user_access_token_scopes.userAccessTokenId",
          "user_access_tokens.id",
        )
        .where("user_access_token_scopes.accountId", team.accountId),
    )
    .whereExists(queryOwnerIsMember(team.teamId, "user_access_tokens.userId"))
    .orderBy("user_access_tokens.createdAt", "desc")
    .orderBy("user_access_tokens.id", "desc");
}

/**
 * The live authorizations the team's members gave applications on the team
 * (the Argos CLI included), newest first. Callers check the viewer
 * administers the team.
 */
export function listTeamMemberAuthorizedApps(team: TeamRef) {
  return OAuthGrant.query()
    .whereNull("oauth_grants.revokedAt")
    .whereExists(
      OAuthGrantAccount.query()
        .whereColumn("oauth_grant_accounts.oauthGrantId", "oauth_grants.id")
        .where("oauth_grant_accounts.accountId", team.accountId),
    )
    .whereExists(queryOwnerIsMember(team.teamId, "oauth_grants.userId"))
    .orderBy("oauth_grants.createdAt", "desc")
    .orderBy("oauth_grants.id", "desc");
}

/**
 * Take the team out of the scope of a member's personal access token: its
 * next request to the team is rejected, and its owner keeps it for their
 * other accounts. A token left without any account reaches nothing, so it is
 * deleted.
 */
export async function revokeTeamMemberAccessToken(args: {
  account: Account;
  auth: AuthViewer;
  tokenId: string;
}): Promise<void> {
  const { account, auth, tokenId } = args;
  await assertTeamAdmin({ account, auth });
  if (!isValidPgBigInt(tokenId)) {
    throw boom(404, "API key not found.");
  }
  await transaction(async (trx) => {
    const deleted = await UserAccessTokenScope.query(trx)
      .where({ userAccessTokenId: tokenId, accountId: account.id })
      .delete();
    if (deleted === 0) {
      throw boom(404, "API key not found.");
    }
    const token = await UserAccessToken.query(trx)
      .select("id", "name", "userId")
      .findById(tokenId)
      .withGraphFetched("user.account");
    invariant(token, "A scoped access token is missing");
    await recordAuditTrail({
      trx,
      actor: auth,
      action: "member.access_token_revoked",
      accountId: account.id,
      data: {
        member: toAuditAccountRef(token.user.account),
        name: token.name,
      },
    });
    await UserAccessToken.query(trx)
      .findById(tokenId)
      .whereNotExists(
        UserAccessTokenScope.query(trx).where("userAccessTokenId", tokenId),
      )
      .delete();
  });
}

/**
 * Take the team out of an application a member authorized, like
 * {@link revokeTeamMemberAccessToken}. An authorization left without any
 * account is revoked, with its tokens.
 */
export async function revokeTeamMemberAuthorizedApp(args: {
  account: Account;
  auth: AuthViewer;
  grantId: string;
}): Promise<void> {
  const { account, auth, grantId } = args;
  await assertTeamAdmin({ account, auth });
  if (!isValidPgBigInt(grantId)) {
    throw boom(404, "Application not found.");
  }
  await transaction(async (trx) => {
    const deleted = await OAuthGrantAccount.query(trx)
      .where({ oauthGrantId: grantId, accountId: account.id })
      .delete();
    if (deleted === 0) {
      throw boom(404, "Application not found.");
    }
    const grant = await OAuthGrant.query(trx)
      .findById(grantId)
      .withGraphFetched("[client, user.account]");
    invariant(grant, "A scoped authorization is missing");
    await recordAuditTrail({
      trx,
      actor: auth,
      action: "member.app_revoked",
      accountId: account.id,
      data: {
        member: toAuditAccountRef(grant.user.account),
        name: grant.client.clientName,
      },
    });
    const remaining = await OAuthGrantAccount.query(trx)
      .where("oauthGrantId", grantId)
      .resultSize();
    if (remaining === 0) {
      await revokeGrant(grantId, trx);
    }
  });
}
