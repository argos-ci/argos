import { addMonths } from "@argos/util/date";
import type { PartialModelObject, WithGraphModel } from "objection";

import {
  ClosedAccount,
  type Account,
  type ClosedAccountReason,
} from "@/database/models";

const LOGIN_RETENTION_MONTHS = 12;
const RECORD_RETENTION_MONTHS = 60;

/**
 * The identity record of an account about to be deleted. Insert it in the
 * deletion's transaction: it then exists exactly when the data it keeps is
 * gone.
 */
export async function getClosedAccountRecord(args: {
  account: WithGraphModel<
    Account,
    "[githubAccount,user.[emails,gitlabUser,googleUser]]"
  >;
  reason: ClosedAccountReason;
}): Promise<PartialModelObject<ClosedAccount>> {
  const { account, reason } = args;
  const { githubAccount, user } = account;
  const emails = new Set(user?.emails.map((userEmail) => userEmail.email));
  if (user?.email) {
    emails.add(user.email);
  }
  return {
    accountId: account.id,
    userId: account.userId,
    ownerIds: account.teamId ? await account.$getOwnerIds() : null,
    reason,
    name: account.name,
    emails: [...emails],
    logins: {
      slug: account.slug,
      github: githubAccount
        ? { id: githubAccount.githubId, login: githubAccount.login }
        : null,
      gitlab: user?.gitlabUser
        ? {
            id: user.gitlabUser.gitlabId,
            username: user.gitlabUser.username,
            baseUrl: user.gitlabUser.baseUrl,
          }
        : null,
      google: user?.googleUser ? { id: user.googleUser.googleId } : null,
    },
  };
}

/**
 * Drop the logins and then the whole record once their retention is over
 * (Décret n° 2021-1362, art. 2 and 3).
 */
export async function purgeClosedAccounts(now: Date) {
  await ClosedAccount.query()
    .patch({ logins: null })
    .whereNotNull("logins")
    .where(
      "createdAt",
      "<",
      addMonths(now, -LOGIN_RETENTION_MONTHS).toISOString(),
    );
  await ClosedAccount.query()
    .delete()
    .where(
      "createdAt",
      "<",
      addMonths(now, -RECORD_RETENTION_MONTHS).toISOString(),
    );
}
