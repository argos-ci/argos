import { Account } from "@/database/models";
import { isValidPgBigInt } from "@/database/util/biginteger";

import type { Context } from "../context";
import { forbidden, notFound, unauthenticated } from "../util";

/**
 * The account a user account id designates, with its user id, under which
 * presence is stored and published.
 */
export async function getUserAccount(
  userAccountId: string,
): Promise<{ account: Account; userId: string }> {
  const account = isValidPgBigInt(userAccountId)
    ? await Account.query().findById(userAccountId)
    : undefined;
  if (!account?.userId) {
    throw notFound("User not found");
  }
  return { account, userId: account.userId };
}

/**
 * The user id behind a user account id, once the viewer is allowed to see that
 * user's presence.
 *
 * Presence (last seen, timezone) is personal data: visible only to the user
 * themselves or someone who shares a team with them. Mirrors how `User.sessions`
 * is owner-gated. Used by the subscription, which must authorize before opening
 * the stream; the `User` presence fields check the same loader.
 */
export async function getViewablePresenceUserId(
  userAccountId: string,
  ctx: Context,
): Promise<string> {
  if (!ctx.auth) {
    throw unauthenticated();
  }
  const { userId } = await getUserAccount(userAccountId);
  const canView = await ctx.loaders.UsersShareTeam.load({
    aUserId: ctx.auth.user.id,
    bUserId: userId,
  });
  if (!canView) {
    throw forbidden();
  }
  return userId;
}
