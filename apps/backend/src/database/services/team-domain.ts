import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";

import { recordAuditTrail } from "@/audit-log/record";
import type { AuthViewer } from "@/auth/payload";
import { sanitizeEmail } from "@/util/email";
import { boom } from "@/util/error";
import {
  checkIsPublicEmailDomain,
  filterOutPublicEmailDomains,
} from "@/util/public-email-domains";

import { isUniqueViolationError } from "../error";
import { Account } from "../models/Account";
import { TeamDomain } from "../models/TeamDomain";
import { TeamUser } from "../models/TeamUser";
import { User } from "../models/User";
import { UserEmail } from "../models/UserEmail";
import { transaction } from "../transaction";
import { assertTeamAdmin } from "./team-member";

const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export type AutoInvite = {
  id: string;
  teamId: string;
  domain: string;
  email: string;
};

function getEmailDomain(email: string) {
  const sanitizedEmail = sanitizeEmail(email);
  const atIndex = sanitizedEmail.lastIndexOf("@");
  if (atIndex === -1 || atIndex === sanitizedEmail.length - 1) {
    return null;
  }
  return sanitizedEmail.slice(atIndex + 1);
}

function normalizeTeamDomain(value: string) {
  const domain = value.trim().toLowerCase();
  if (!DOMAIN_REGEX.test(domain)) {
    throw new Error("Invalid domain");
  }
  return domain;
}

async function getVerifiedEmailByDomain(args: {
  userId: string;
  trx?: TransactionOrKnex | undefined;
}) {
  const userEmails = await UserEmail.query(args.trx)
    .select("email")
    .where("userId", args.userId)
    .where("verified", true)
    .orderBy("email", "asc");

  const emailByDomain = new Map<string, string>();
  userEmails.forEach((userEmail) => {
    const domain = getEmailDomain(userEmail.email);
    if (domain && !emailByDomain.has(domain)) {
      emailByDomain.set(domain, userEmail.email);
    }
  });

  return emailByDomain;
}

async function findVerifiedEmailForDomain(args: {
  userId: string;
  domain: string;
  trx?: TransactionOrKnex;
}) {
  const emailByDomain = await getVerifiedEmailByDomain(args);
  return emailByDomain.get(args.domain) ?? null;
}

export async function getAutoInvitesForUser(args: {
  userId: string;
  trx?: TransactionOrKnex;
}): Promise<AutoInvite[]> {
  const emailByDomain = await getVerifiedEmailByDomain(args);
  if (emailByDomain.size === 0) {
    return [];
  }

  const teamDomains = await TeamDomain.query(args.trx)
    .whereIn("domain", [...emailByDomain.keys()])
    .whereNotExists(
      TeamUser.query(args.trx)
        .select(1)
        .where("userId", args.userId)
        .whereRaw('team_users."teamId" = team_domains."teamId"'),
    )
    .orderBy("createdAt", "asc");

  const autoInvitesByTeamId = new Map<string, AutoInvite>();
  teamDomains.forEach((teamDomain) => {
    if (autoInvitesByTeamId.has(teamDomain.teamId)) {
      return;
    }

    const email = emailByDomain.get(teamDomain.domain);
    invariant(email, "Expected verified email for team domain");
    autoInvitesByTeamId.set(teamDomain.teamId, {
      id: teamDomain.id,
      teamId: teamDomain.teamId,
      domain: teamDomain.domain,
      email,
    });
  });

  return [...autoInvitesByTeamId.values()];
}

export async function hasAutoInviteForUser(args: {
  userId: string;
  trx?: TransactionOrKnex;
}) {
  const autoInvites = await getAutoInvitesForUser(args);
  return autoInvites.length > 0;
}

/**
 * The email domain a user may open one of their teams to, or null when they
 * have none.
 *
 * Only verified addresses count — an unverified one would let anyone claim a
 * domain they do not own — and consumer providers are excluded, since sharing a
 * provider with a stranger says nothing about working with them. The primary
 * address wins when several qualify: it is the one the user thinks of as theirs.
 */
export async function getEligibleAutoJoinDomain(args: {
  userId: string;
  trx?: TransactionOrKnex | undefined;
}): Promise<string | null> {
  const emailByDomain = await getVerifiedEmailByDomain(args);
  // Returned before the provider list is consulted: a user with no verified
  // address has nothing to offer either way, and this saves loading it.
  if (emailByDomain.size === 0) {
    return null;
  }

  const eligibleDomains = await filterOutPublicEmailDomains([
    ...emailByDomain.keys(),
  ]);
  if (eligibleDomains.length === 0) {
    return null;
  }

  const user = await User.query(args.trx).findById(args.userId).select("email");
  const primaryDomain = user?.email ? getEmailDomain(user.email) : null;
  if (primaryDomain && eligibleDomains.includes(primaryDomain)) {
    return primaryDomain;
  }

  return eligibleDomains[0] ?? null;
}

/**
 * Let anyone with a verified address on the user's own email domain join the
 * team automatically.
 *
 * Returns the domain that was opened, or null when there is none to open.
 * Idempotent, so re-running it on an already-open team is a no-op.
 *
 * `expectedDomain` is the domain the user was shown when they agreed. Passing it
 * is what keeps consent and effect the same thing: without it the domain is
 * re-derived here, so verifying or re-primarying an address between the offer and
 * the submit would open the team to a domain the user never saw. Omitted only by
 * callers that never displayed one.
 *
 * The caller owns the permission check on the team; this only guarantees the
 * domain is the user's to offer.
 */
export async function enableTeamDomainAutoJoin(args: {
  auth: AuthViewer;
  teamId: string;
  expectedDomain?: string | null | undefined;
  trx?: TransactionOrKnex;
}): Promise<string | null> {
  const { auth, teamId } = args;
  const domain = await getEligibleAutoJoinDomain({
    userId: auth.user.id,
    trx: args.trx,
  });
  if (!domain) {
    return null;
  }
  if (args.expectedDomain && args.expectedDomain !== domain) {
    return null;
  }

  await transaction(args.trx, async (trx) => {
    const inserted = await TeamDomain.query(trx)
      .insert({ teamId, domain })
      .onConflict(["teamId", "domain"])
      .ignore()
      .returning("id");
    // An ignored conflict hands back the input, without an id.
    if (!inserted.id) {
      return;
    }
    const teamAccount = await Account.query(trx)
      .select("id")
      .findOne({ teamId });
    invariant(teamAccount, "A team has no account");
    await recordAuditTrail({
      trx,
      actor: auth,
      action: "domain.added",
      accountId: teamAccount.id,
      data: { domain },
    });
  });

  return domain;
}

export async function hasAutoInviteForTeam(args: {
  userId: string;
  teamId: string;
  trx?: TransactionOrKnex;
}) {
  const emailByDomain = await getVerifiedEmailByDomain(args);
  if (emailByDomain.size === 0) {
    return false;
  }

  const teamDomain = await TeamDomain.query(args.trx)
    .select("id")
    .where("teamId", args.teamId)
    .whereIn("domain", [...emailByDomain.keys()])
    .first();

  return Boolean(teamDomain);
}

/**
 * Whether the email is on one of the team's verified domains.
 */
export async function checkIsTeamDomainEmail(args: {
  teamId: string;
  email: string;
}) {
  const domain = getEmailDomain(args.email);
  if (!domain) {
    return false;
  }
  const teamDomain = await TeamDomain.query()
    .select("id")
    .findOne({ teamId: args.teamId, domain });
  return Boolean(teamDomain);
}

/**
 * List a team's verified email domains, alphabetically.
 */
export async function listTeamDomains(teamId: string): Promise<TeamDomain[]> {
  return TeamDomain.query().where({ teamId }).orderBy("domain", "asc");
}

/**
 * Add a verified email domain to a team, so anyone with an address on it joins
 * automatically.
 *
 * Shared by the GraphQL API and the public REST API. Two rules make this safe
 * and must hold on every write path:
 * - the domain must not be a public email provider, otherwise every Gmail user
 *   who signs up would be offered the team;
 * - the acting user must themselves hold a verified address on it, so a team
 *   can only be opened to a domain its administrator demonstrably belongs to.
 */
export async function addTeamDomain(args: {
  account: Account;
  auth: AuthViewer;
  domain: string;
}): Promise<TeamDomain> {
  const teamId = await assertTeamAdmin(args);

  const domain = (() => {
    try {
      return normalizeTeamDomain(args.domain);
    } catch {
      throw boom(400, "Invalid domain", { field: "domain" });
    }
  })();

  if (await checkIsPublicEmailDomain(domain)) {
    throw boom(
      400,
      "This is a public email provider, so anyone could join. Use a domain your organization owns.",
      { field: "domain" },
    );
  }

  const verifiedEmail = await findVerifiedEmailForDomain({
    userId: args.auth.user.id,
    domain,
  });
  if (!verifiedEmail) {
    throw boom(
      400,
      "You must have a verified email address matching this domain",
      { field: "domain" },
    );
  }

  try {
    // Insert straight away rather than checking first: two concurrent requests
    // would both pass an existence check, and the unique index on
    // (teamId, domain) is what actually decides. The loser lands in the catch.
    return await transaction(async (trx) => {
      const teamDomain = await TeamDomain.query(trx).insertAndFetch({
        teamId,
        domain,
      });
      await recordAuditTrail({
        trx,
        actor: args.auth,
        action: "domain.added",
        accountId: args.account.id,
        data: { domain },
      });
      return teamDomain;
    });
  } catch (error) {
    if (isUniqueViolationError(error)) {
      throw boom(400, "This domain is already linked to this team", {
        field: "domain",
      });
    }
    throw error;
  }
}

/**
 * Remove a verified email domain from a team. New sign-ups on it no longer
 * join automatically; members who already joined stay.
 */
export async function removeTeamDomain(args: {
  account: Account;
  auth: AuthViewer;
  domain: string;
}): Promise<void> {
  const teamId = await assertTeamAdmin(args);
  const domain = args.domain.toLowerCase();
  await transaction(async (trx) => {
    const deleted = await TeamDomain.query(trx)
      .where({ teamId, domain })
      .delete();
    if (deleted === 0) {
      throw boom(404, "Team domain not found.");
    }
    await recordAuditTrail({
      trx,
      actor: args.auth,
      action: "domain.removed",
      accountId: args.account.id,
      data: { domain },
    });
  });
}
