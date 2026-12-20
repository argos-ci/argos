import { assertNever } from "@argos/util/assertNever";
import { slugify } from "@argos/util/slug";
import type { PartialModelRow } from "objection";

import { boom } from "@/util/error";
import { redisLock } from "@/util/redis";

import { Account } from "../models/Account";
import { Team } from "../models/Team";
import { TeamUser } from "../models/TeamUser";
import { transaction } from "../transaction";
import { parseAccountName } from "./account";
import { DEFAULT_SPEND_LIMIT } from "./spend-limit";

const resolveTeamSlug = async (name: string, index = 0): Promise<string> => {
  const nameSlug = slugify(name);
  const slug = index
    ? // Be sure the slug is not too long (max 48 chars)
      `${nameSlug.slice(0, 48 - 1 - String(index).length)}-${index}`
    : nameSlug;

  const existingAccount = await Account.query().select("id").findOne({ slug });

  if (!existingAccount) {
    return slug;
  }

  return resolveTeamSlug(name, index + 1);
};

export const createTeamAccount = async (props: {
  name: string;
  ownerId: string;
  githubAccountId?: string | null;
}) => {
  const name = parseAccountName(props.name);
  const slug = await resolveTeamSlug(name);
  return transaction(async (trx) => {
    const team = await Team.query(trx).insertAndFetch({
      defaultUserLevel: "member",
    });
    await TeamUser.query(trx).insert({
      userId: props.ownerId,
      teamId: team.id,
      userLevel: "owner",
    });
    const accountData: PartialModelRow<Account> = {
      name,
      slug,
      teamId: team.id,
      meteredSpendLimitByPeriod: DEFAULT_SPEND_LIMIT,
      blockWhenSpendLimitIsReached: true,
    };
    if (props.githubAccountId) {
      accountData.githubAccountId = props.githubAccountId;
    }
    return Account.query(trx).insertAndFetch(accountData);
  });
};

/** Teams a user can create a day from the app. */
const MAX_TEAMS_CREATED_PER_DAY = 10;

/**
 * Create a team for the user creating it from the app, at most
 * `MAX_TEAMS_CREATED_PER_DAY` a day: every query listing a user's teams grows
 * with each one, so a script creating them in a loop slows down its own
 * account and the database.
 */
export async function createTeamAccountForUser(props: {
  name: string;
  ownerId: string;
}) {
  // Counted and created under one lock: concurrent creations would all pass
  // the count otherwise.
  return redisLock.acquire(["create-team", props.ownerId], async () => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const count = await Team.query()
      .whereIn(
        "id",
        TeamUser.query()
          .select("teamId")
          .where({ userId: props.ownerId, userLevel: "owner" }),
      )
      .where("createdAt", ">", since)
      .resultSize();
    if (count >= MAX_TEAMS_CREATED_PER_DAY) {
      throw boom(
        429,
        `You can create up to ${MAX_TEAMS_CREATED_PER_DAY} teams a day. Try again in 24 hours.`,
      );
    }
    return createTeamAccount(props);
  });
}

/**
 * Get the label for a given team user level.
 */
export function getTeamUserLevelLabel(level: TeamUser["userLevel"]) {
  switch (level) {
    case "owner":
      return "Owner";
    case "billing":
      return "Billing";
    case "member":
      return "Member";
    case "contributor":
      return "Contributor";
    default:
      assertNever(level);
  }
}
