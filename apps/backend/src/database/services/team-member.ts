/**
 * Team membership: listing members, changing their level, removing them, and
 * the team-wide settings that govern how people join.
 *
 * Shared by the GraphQL API (`Team.members`, `setTeamMemberLevel`,
 * `removeUserFromTeam`, …) and the public REST API
 * (`/accounts/{accountSlug}/members`) so both enforce the exact same
 * authorization and the same rules.
 *
 * Services throw `HTTPError` (via `boom`); the GraphQL layer converts them to
 * GraphQL errors with `toGraphQLError`.
 */
import type { TeamUserLevelSchema } from "@argos/schemas/team-user-level";
import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";
import type { z } from "zod";

import {
  getUserId,
  recordAuditTrail,
  recordAuditTrails,
  toAuditAccountRef,
  type AuditActor,
} from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import { boom } from "@/util/error";

import { Account } from "../models/Account";
import type { AuditTrailData } from "../models/AuditTrail";
import { GithubAccountMember } from "../models/GithubAccountMember";
import { Team } from "../models/Team";
import { TeamScimUser } from "../models/TeamScimUser";
import { TeamUser } from "../models/TeamUser";
import { transaction } from "../transaction";
import { isValidPgBigInt } from "../util/biginteger";

export type TeamUserLevel = z.infer<typeof TeamUserLevelSchema>;

/** Level applied to members that were not given one explicitly. */
export type TeamDefaultUserLevel = Team["defaultUserLevel"];

/**
 * Assert that `user` administers the team behind `account`, and return the
 * team id. Throws `400` when the account is not a team, `403` when the user is
 * not one of its administrators.
 *
 * This is the single authorization gate for every mutation in this module, so
 * the GraphQL API and the REST API can never drift on who is allowed to manage
 * a team.
 */
export async function assertTeamAdmin(args: {
  account: Account;
  auth: AuthViewer;
}): Promise<string> {
  const { account, auth } = args;
  if (account.type !== "team" || !account.teamId) {
    throw boom(400, "This account is not a team.");
  }
  const permissions = await account.$getPermissions(auth);
  if (!permissions.includes("admin")) {
    throw boom(403, "You are not an administrator of this team.");
  }
  return account.teamId;
}

/**
 * Load an account by id, for the GraphQL API, which routes on account ids. The
 * REST API resolves the account from the token scope instead.
 *
 * Deliberately does *not* authorize: every mutation below that takes the
 * account calls {@link assertTeamAdmin} itself, so authorization happens
 * exactly once and cannot be skipped by a caller that forgot it.
 */
export async function loadAccountById(id: string): Promise<Account> {
  if (!isValidPgBigInt(id)) {
    throw boom(400, "Invalid ID.");
  }
  const account = await Account.query().findById(id);
  if (!account) {
    throw boom(404, "Account not found.");
  }
  return account;
}

/** Ordering options for a team member listing. */
export type TeamMembersOrder = "date" | "name-asc" | "name-desc";

export type TeamMemberFilters = {
  /** Match members on their account name, slug, or email. */
  search?: string | null | undefined;
  /** Restrict to the given levels. */
  levels?: TeamUserLevel[] | null | undefined;
  /**
   * Restrict to members that are part of the GitHub SSO (`true`) or not
   * (`false`). Ignored when the team has no GitHub SSO configured.
   */
  sso?: boolean | null | undefined;
  orderBy?: TeamMembersOrder | undefined;
};

/**
 * Build the query listing a team's members, with the joined user account so
 * callers can serialize them. Callers apply their own pagination (`range`).
 *
 * Takes the loaded `Team` rather than an id so the GraphQL resolver can pass
 * the one it already has from its DataLoader.
 */
export function queryTeamMembers(args: {
  team: Team;
  filters?: TeamMemberFilters;
}) {
  const { team, filters = {} } = args;
  const { search, levels, sso, orderBy = "date" } = filters;

  const query = TeamUser.query()
    .withGraphJoined("user.account")
    .where("team_users.teamId", team.id);

  switch (orderBy) {
    case "date":
      query.orderBy("team_users.id", "DESC");
      break;
    case "name-asc":
      query
        .orderBy("user:account.name", "ASC")
        .orderBy("user:account.slug", "ASC");
      break;
    case "name-desc":
      query
        .orderBy("user:account.name", "DESC")
        .orderBy("user:account.slug", "DESC");
      break;
  }

  if (levels && levels.length > 0) {
    query.whereIn("team_users.userLevel", levels);
  }

  if (search) {
    query.where((qb) => {
      qb.where("user:account.name", "ilike", `%${search}%`)
        .orWhere("user:account.slug", "ilike", `%${search}%`)
        .orWhere("user.email", "ilike", `%${search}%`);
    });
  }

  // Filtering on SSO membership is only meaningful when SSO is configured.
  const ssoGithubAccountId = team.ssoGithubAccountId;
  if (ssoGithubAccountId && typeof sso === "boolean") {
    const ssoMemberIds = GithubAccountMember.query()
      .select("githubMemberId")
      .where("githubAccountId", ssoGithubAccountId);
    if (sso) {
      query.whereIn("user:account.githubAccountId", ssoMemberIds);
    } else {
      query.where((qb) => {
        qb.whereNull("user:account.githubAccountId").orWhereNotIn(
          "user:account.githubAccountId",
          ssoMemberIds,
        );
      });
    }
  }

  return query;
}

/**
 * Resolve the team membership of the account identified by `userAccountId`,
 * or throw `404`. Used by the mutations below, which all address a member by
 * their *account* id (the public identifier) rather than their user id.
 */
async function getTeamUserByAccountId(args: {
  teamId: string;
  userAccountId: string;
}): Promise<{ teamUser: TeamUser; userAccount: Account }> {
  const { teamId, userAccountId } = args;
  if (!isValidPgBigInt(userAccountId)) {
    throw boom(400, "Invalid user account ID.");
  }
  const userAccount = await Account.query().findById(userAccountId);
  if (!userAccount?.userId) {
    throw boom(404, "User not found.");
  }
  const teamUser = await TeamUser.query().findOne({
    teamId,
    userId: userAccount.userId,
  });
  if (!teamUser) {
    throw boom(404, "This user is not a member of the team.");
  }
  return { teamUser, userAccount };
}

/**
 * Set a member's level on a team. No-op when the member already holds it.
 */
export async function setTeamMemberLevel(args: {
  account: Account;
  auth: AuthViewer;
  userAccountId: string;
  level: TeamUserLevel;
}): Promise<TeamUser> {
  const teamId = await assertTeamAdmin(args);
  const { teamUser, userAccount } = await getTeamUserByAccountId({
    teamId,
    userAccountId: args.userAccountId,
  });

  if (teamUser.userLevel === args.level) {
    return teamUser;
  }

  const from = teamUser.userLevel;
  return transaction(async (trx) => {
    const updated = await teamUser
      .$query(trx)
      .patchAndFetch({ userLevel: args.level });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "member.level_changed",
      accountId: args.account.id,
      data: { member: toAuditAccountRef(userAccount), from, to: args.level },
    });
    return updated;
  });
}

/**
 * Remove a member from a team.
 */
export async function removeTeamMember(args: {
  account: Account;
  auth: AuthViewer;
  userAccountId: string;
}): Promise<{ teamMemberId: string }> {
  const teamId = await assertTeamAdmin(args);
  const { teamUser } = await getTeamUserByAccountId({
    teamId,
    userAccountId: args.userAccountId,
  });
  await deleteTeamMembership({
    teamId,
    teamUserId: teamUser.id,
    actor: args.auth,
  });
  return { teamMemberId: teamUser.id };
}

/**
 * Delete a team membership, without any authorization: callers decide who may
 * remove whom (an administrator, the team's Identity Provider).
 *
 * A team must always keep at least one member, and at least one owner: removing
 * the second-to-last member promotes the remaining one to owner, so a team can
 * never end up with members but nobody able to administer it.
 */
export async function deleteTeamMembership(args: {
  teamId: string;
  teamUserId: string;
  /** Who removes the member: the member themselves when they leave. */
  actor: AuditActor;
  trx?: TransactionOrKnex;
}): Promise<void> {
  const { teamId, teamUserId, actor } = args;
  await transaction(args.trx, async (trx) => {
    // Both rules below are statements about the whole membership, so the set
    // has to be read under a lock: counting outside the transaction lets two
    // concurrent removals each see two members, each pass the guard, and each
    // delete — leaving the team with nobody in it. `forUpdate` makes the second
    // request wait and re-read, so it sees the team the first one left behind.
    //
    // Not covered by a test: two `removeTeamMember` calls raced with
    // `Promise.all` do not reliably interleave, because the second spends three
    // queries on authorization before it opens its transaction, by which time
    // the first has usually committed. A test that passes either way would
    // advertise coverage this does not have.
    const members = await TeamUser.query(trx)
      .where({ teamId })
      .select("id")
      .forUpdate();

    if (members.length <= 1) {
      throw boom(403, "Can't remove the last user of a team.");
    }

    const [deleted] = await TeamUser.query(trx)
      .where("id", teamUserId)
      .delete()
      .returning("userId");
    if (!deleted) {
      throw boom(404, "This user is not a member of the team.");
    }

    // The account stays the person's own: the team's IdP loses the right its
    // SCIM had to sign in to an account it created for them, even if they
    // come back.
    await TeamScimUser.query(trx)
      .where({ teamId, userId: deleted.userId })
      .patch({ userCreated: false });

    // The last one left is the only one, so it must be the owner.
    if (members.length === 2) {
      await TeamUser.query(trx).where({ teamId }).patch({ userLevel: "owner" });
    }

    await recordMembershipsEnded({
      trx,
      actor,
      memberships: [{ teamId, userId: deleted.userId }],
    });
  });
}

/**
 * Change the level of a member, without any authorization, like
 * {@link deleteTeamMembership}. Does nothing for a user who is not a member.
 *
 * A team must keep an owner, or nobody is left to administer it: demoting the
 * last one is skipped rather than refused, so it never fails the rest of the
 * caller's work — an Identity Provider retrying a rejected provisioning would
 * never get the person in at all.
 */
export async function changeTeamMembershipLevel(args: {
  teamId: string;
  userId: string;
  level: TeamUserLevel;
  actor: AuditActor;
  trx?: TransactionOrKnex;
}): Promise<void> {
  const { teamId, userId, level, actor } = args;
  await transaction(args.trx, async (trx) => {
    const teamUser = await TeamUser.query(trx)
      .select("id", "userLevel")
      .findOne({ teamId, userId });
    if (!teamUser || teamUser.userLevel === level) {
      return;
    }
    if (teamUser.userLevel === "owner") {
      // Locked, so two demotions can't each count the other owner and both
      // pass.
      const owners = await TeamUser.query(trx)
        .select("id")
        .where({ teamId, userLevel: "owner" })
        .forUpdate();
      if (owners.length <= 1) {
        return;
      }
    }
    await TeamUser.query(trx).findById(teamUser.id).patch({ userLevel: level });
    const { getTeamAccountId, getMember } = await loadMembershipRefs(trx, [
      { teamId, userId },
    ]);
    await recordAuditTrail({
      trx,
      actor,
      action: "member.level_changed",
      accountId: getTeamAccountId(teamId),
      data: { member: getMember(userId), from: teamUser.userLevel, to: level },
    });
  });
}

/**
 * Set the level given to members that join a team without an explicit one
 * (through the invite link or a verified email domain).
 */
export async function setTeamDefaultUserLevel(args: {
  account: Account;
  auth: AuthViewer;
  level: TeamDefaultUserLevel;
}): Promise<Account> {
  const teamId = await assertTeamAdmin(args);
  await transaction(async (trx) => {
    const team = await Team.query(trx)
      .select("defaultUserLevel")
      .findById(teamId)
      .forUpdate();
    invariant(team, "A team account has no team");
    if (team.defaultUserLevel === args.level) {
      return;
    }
    await Team.query(trx)
      .findById(teamId)
      .patch({ defaultUserLevel: args.level });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "team.default_level_changed",
      accountId: args.account.id,
      data: { from: team.defaultUserLevel, to: args.level },
    });
  });
  return args.account;
}

/**
 * Rotate a team's invite link, invalidating the previous one. Returns the new
 * link so callers can hand it straight back.
 */
export async function resetTeamInviteLink(args: {
  account: Account;
  auth: AuthViewer;
}): Promise<string> {
  const teamId = await assertTeamAdmin(args);
  const team = await Team.query().findById(teamId);
  invariant(team, "team not found");
  // `$query().patch` writes the new secret back onto the instance, so
  // `$getInviteLink` builds the link from it without another read.
  await transaction(async (trx) => {
    await team.$query(trx).patch({ inviteSecret: Team.generateInviteSecret() });
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "invite_link.reset",
      accountId: args.account.id,
    });
  });
  return team.$getInviteLink();
}

type MembershipRef = { teamId: string; userId: string };

/**
 * The accounts naming the teams and the members of `memberships` in the audit
 * log, read in the transaction that changed them.
 */
async function loadMembershipRefs(
  trx: TransactionOrKnex,
  memberships: MembershipRef[],
) {
  const [teamAccounts, memberAccounts] = await Promise.all([
    Account.query(trx)
      .select("id", "teamId")
      .whereIn("teamId", [...new Set(memberships.map((m) => m.teamId))]),
    Account.query(trx).whereIn("userId", [
      ...new Set(memberships.map((m) => m.userId)),
    ]),
  ]);
  return {
    getTeamAccountId: (teamId: string) => {
      const teamAccount = teamAccounts.find((a) => a.teamId === teamId);
      invariant(teamAccount, "A team has no account");
      return teamAccount.id;
    },
    getMember: (userId: string) => {
      const memberAccount = memberAccounts.find((a) => a.userId === userId);
      invariant(memberAccount, "A team member has no account");
      return toAuditAccountRef(memberAccount);
    },
  };
}

/**
 * Record that users joined teams, in the transaction that added them: by
 * themselves, added by an administrator, or provisioned by the team's
 * Identity Provider.
 */
export async function recordMembersJoined(args: {
  trx: TransactionOrKnex;
  actor: AuditActor;
  memberships: (MembershipRef & { level: TeamUserLevel })[];
  method: AuditTrailData["member.joined"]["method"];
}): Promise<void> {
  const { trx, actor, memberships, method } = args;
  if (memberships.length === 0) {
    return;
  }
  const { getTeamAccountId, getMember } = await loadMembershipRefs(
    trx,
    memberships,
  );
  await recordAuditTrails({
    trx,
    actor,
    entries: memberships.map(({ teamId, userId, level }) => ({
      action: "member.joined",
      accountId: getTeamAccountId(teamId),
      data: { member: getMember(userId), level, method },
    })),
  });
}

/**
 * Record that users are no longer members of teams, in the transaction that
 * removed them: they left when they are the actor, else they were removed.
 */
export async function recordMembershipsEnded(args: {
  trx: TransactionOrKnex;
  actor: AuditActor;
  memberships: MembershipRef[];
}): Promise<void> {
  const { trx, actor, memberships } = args;
  if (memberships.length === 0) {
    return;
  }
  const { getTeamAccountId, getMember } = await loadMembershipRefs(
    trx,
    memberships,
  );
  const actorUserId = getUserId(actor);
  await recordAuditTrails({
    trx,
    actor,
    entries: memberships.map(({ teamId, userId }) => ({
      action: userId === actorUserId ? "member.left" : "member.removed",
      accountId: getTeamAccountId(teamId),
      data: { member: getMember(userId) },
    })),
  });
}
