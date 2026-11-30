import { Account, TeamUser, type User } from "@/database/models";
import { isValidPgBigInt } from "@/database/util/biginteger";

import { forbidden, notFound, unauthenticated } from "../util";

/**
 * Whether two users share at least one team. A user always "shares" with
 * themselves.
 */
async function usersShareTeam(
  aUserId: string,
  bUserId: string,
): Promise<boolean> {
  if (aUserId === bUserId) {
    return true;
  }
  const rows = await TeamUser.query()
    .whereIn("userId", [aUserId, bUserId])
    .select("userId", "teamId");
  const aTeamIds = new Set(
    rows.filter((row) => row.userId === aUserId).map((row) => row.teamId),
  );
  return rows.some((row) => row.userId === bUserId && aTeamIds.has(row.teamId));
}

/**
 * The account a `User` id designates, with its user id. A `User` node's id is
 * its account id, while presence is stored and published under the user id.
 */
export async function getUserAccount(
  id: string,
): Promise<{ account: Account; userId: string }> {
  const account = isValidPgBigInt(id)
    ? await Account.query().findById(id)
    : undefined;
  if (!account?.userId) {
    throw notFound("User not found");
  }
  return { account, userId: account.userId };
}

/**
 * The user id whose presence a `User` id designates, once the viewer is
 * allowed to see it.
 *
 * Presence (last seen, timezone) is personal data: visible only to the user
 * themselves or someone who shares a team with them. Mirrors how `User.sessions`
 * is owner-gated. Used by the subscription, which must authorize before opening
 * the stream; the equivalent field-level gate is batched via the
 * `UsersShareTeam` loader.
 */
export async function getViewablePresenceUserId(
  id: string,
  viewer: User | null,
): Promise<string> {
  if (!viewer) {
    throw unauthenticated();
  }
  const { userId } = await getUserAccount(id);
  if (!(await usersShareTeam(viewer.id, userId))) {
    throw forbidden();
  }
  return userId;
}
