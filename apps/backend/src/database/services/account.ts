import type { ErrorCode } from "@argos/error-types";
import { AccountNameSchema, TeamNameSchema } from "@argos/schemas/account";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { slugify } from "@argos/util/slug";
import type { PartialModelRow, TransactionOrKnex } from "objection";

import { ARGOS_ACTOR } from "@/audit-log/record";
import { generateAuthEmailCode, verifyAuthEmailCode } from "@/auth/email";
import { sendEmailTemplate } from "@/email/send-email-template";
import { sendNotification } from "@/notification";
import { getSlugFromEmail, sanitizeEmail } from "@/util/email";
import { boom } from "@/util/error";
import { redisLock } from "@/util/redis";
import type { RequestLocation } from "@/util/request-location";

import { Account } from "../models/Account";
import { GithubAccount } from "../models/GithubAccount";
import type { GitlabUser } from "../models/GitlabUser";
import { GoogleUser } from "../models/GoogleUser";
import { Team } from "../models/Team";
import { TeamInvite } from "../models/TeamInvite";
import { TeamScimUser } from "../models/TeamScimUser";
import { TeamUser } from "../models/TeamUser";
import { User } from "../models/User";
import { transaction } from "../transaction";
import { Model } from "../util/model";
import { getPartialModelUpdate } from "../util/update";
import { checkIsTeamDomainEmail } from "./team-domain";
import {
  changeTeamMembershipLevel,
  deleteTeamMembership,
  recordMembersJoined,
} from "./team-member";
import { claimEmail, releaseUnverifiedPrimaryEmail } from "./user-email";

const RESERVED_SLUGS = [
  "auth",
  "checkout-success",
  "login",
  "vercel",
  "invite",
  "teams",
  "verify",
  "new",
  "invites",
  "account",
];

type AccountAuthResult = {
  account: Account;
  creation: boolean;
};

/**
 * Find the user an email links to. Only a verified email links: anyone can add
 * an unverified email to their account, and linking on it would hand them the
 * login meant for the email's owner.
 */
async function findUserByVerifiedEmail(email: string) {
  return User.query()
    .withGraphFetched("account")
    .whereExists(User.relatedQuery("verifiedEmails").where("email", email))
    .first();
}

/**
 * The user this team's SCIM created with the email, which it may hold
 * unverified.
 */
async function findUserCreatedByTeamScim(args: {
  email: string;
  teamId: string;
}) {
  return User.query()
    .withGraphFetched("account")
    .whereExists(User.relatedQuery("emails").where("email", args.email))
    .whereExists(
      TeamScimUser.query()
        .where("team_scim_users.teamId", args.teamId)
        .where("team_scim_users.userCreated", true)
        .whereColumn("team_scim_users.userId", "users.id"),
    )
    .first();
}

/**
 * Whether the team's SCIM created the user and still provisions them as an
 * active member. Leaving the team by any path drops that for good (see
 * `deleteTeamMembership`), so the team's IdP then needs the same proof as any
 * other team's to reach the account.
 */
async function checkIsScimProvisionedMember(args: {
  teamId: string;
  userId: string;
}) {
  const [scimUser, teamUser] = await Promise.all([
    TeamScimUser.query().select("id").findOne({
      teamId: args.teamId,
      userId: args.userId,
      userCreated: true,
      active: true,
    }),
    TeamUser.query().select("id").findOne({
      teamId: args.teamId,
      userId: args.userId,
    }),
  ]);
  return Boolean(scimUser && teamUser);
}

/**
 * Get the user an email links to, or create one for it with `accountData`.
 *
 * The caller must have proven the email belongs to whoever it acts for, unless
 * `assertedByTeamId` is the team whose IdP or SCIM client vouches for it. Then
 * the user may also be the one this team's SCIM created with the email, held
 * verified or not, and the caller decides whether the team may reach it. A team vouches only for its own verified domains: on any
 * other, a user it creates holds the email unverified, so other teams' domain
 * auto-join, invites and later logins do not trust it, and only this team's
 * invites are accepted.
 */
export async function getOrCreateUserByVerifiedEmail(
  email: string,
  options?: {
    assertedByTeamId?: string;
    accountData?: PartialModelRow<Account>;
  },
) {
  const teamId = options?.assertedByTeamId;
  const [verifiedHolder, scimCreatedHolder, emailVerified] = await Promise.all([
    findUserByVerifiedEmail(email),
    teamId ? findUserCreatedByTeamScim({ email, teamId }) : undefined,
    teamId ? checkIsTeamDomainEmail({ email, teamId }) : true,
  ]);
  const user = verifiedHolder ?? scimCreatedHolder;
  if (user) {
    return { user, account: user.account, creation: false };
  }
  const created = await createAccount({
    email,
    slug: getSlugFromEmail(email),
    emailVerified,
    accountData: options?.accountData,
  });
  if (teamId && !emailVerified) {
    await acceptAllInvitesForEmail({ email, userId: created.user.id, teamId });
  }
  return { ...created, creation: true };
}

/**
 * Run alone, for an email, what gives it an account and links that account to
 * a team. The account is committed before the link: in between, another run
 * would not see whose it is, and would create a second one.
 */
export function lockEmailProvisioning<T>(
  email: string,
  task: () => Promise<T>,
): Promise<T> {
  return redisLock.acquire(["provision-email", email], task);
}

/**
 * Find the team's SCIM record of an email when it tracks another account than
 * the user's, locked.
 */
async function findScimUserToMove(args: {
  trx: TransactionOrKnex;
  teamId: string;
  email: string;
  userId: string;
}) {
  const { trx, teamId, email, userId } = args;
  return (
    TeamScimUser.query(trx)
      .where({ teamId })
      .whereRaw(`lower(coalesce("email", "userName")) = ?`, [email])
      // SCIM may already track the user, under this email or another.
      .whereNotExists(
        TeamScimUser.query(trx).alias("tracked").where({ teamId, userId }),
      )
      .orderBy("id")
      .first()
      .forUpdate()
  );
}

/**
 * Make the user SAML signs in a member of the team.
 *
 * When the team's SCIM tracks another account for their email, theirs replaces
 * it, in the SCIM record and in the team: deactivating the person has to remove
 * the account they use.
 */
async function joinTeamFromSaml(args: {
  team: Pick<Team, "id" | "defaultUserLevel">;
  email: string;
  userId: string;
  /** Whether this login created the user, rather than linking an existing one. */
  userCreated: boolean;
  ssoSubject: string;
  ssoVerifiedAt: string;
}) {
  const { team, email, userId, userCreated, ssoSubject, ssoVerifiedAt } = args;
  const teamId = team.id;
  await transaction(async (trx) => {
    // Locked before the memberships, as `updateScimUser` does.
    const scimUser = await findScimUserToMove({ trx, teamId, email, userId });
    const replacedMember = scimUser
      ? await TeamUser.query(trx)
          .select("id", "userLevel")
          .findOne({ teamId, userId: scimUser.userId })
      : undefined;
    const level =
      replacedMember?.userLevel ?? scimUser?.role ?? team.defaultUserLevel;

    // Even a user created just now may be a member: creating it accepts the
    // invites pending for its email.
    const existing = await TeamUser.query(trx)
      .select("id")
      .findOne({ teamId, userId });
    await TeamUser.query(trx)
      .insert({ teamId, userId, userLevel: level, ssoSubject, ssoVerifiedAt })
      .onConflict(["teamId", "userId"])
      .merge(["ssoSubject", "ssoVerifiedAt", "updatedAt"]);
    if (!existing) {
      await recordMembersJoined({
        trx,
        // Argos adds them at sign-in, on their behalf.
        actor: { type: "argos", user: { id: userId } },
        memberships: [{ teamId, userId, level }],
        method: "sso",
      });
    } else if (scimUser?.role || replacedMember?.userLevel === "owner") {
      // A member keeps their own level, as when SCIM links one, unless the IdP
      // assigns a role or the team could lose its last owner.
      await changeTeamMembershipLevel({
        teamId,
        userId,
        level,
        actor: ARGOS_ACTOR,
        trx,
      });
    }

    if (scimUser) {
      await scimUser.$query(trx).patch({ userId, userCreated });
    }
    if (replacedMember) {
      // Last, since a team can't lose its only member.
      await deleteTeamMembership({
        teamId,
        teamUserId: replacedMember.id,
        actor: ARGOS_ACTOR,
        trx,
      });
    }
  });
}

/**
 * Join SSO teams if needed.
 */
export async function joinSSOTeams(input: {
  githubAccountId: string;
  userId: string;
}) {
  // Find teams that have SSO enabled
  // with the given GitHub account as a member
  // and where the user is not already a member
  const teams = await Team.query()
    .select("teams.id", "teams.defaultUserLevel")
    .joinRelated("ssoGithubAccount.members")
    .where("ssoGithubAccount:members.githubMemberId", input.githubAccountId)
    .whereNotExists(
      TeamUser.query()
        .select(1)
        .where("userId", input.userId)
        .whereRaw('team_users."teamId" = teams.id'),
    );

  // If we found teams, we join the user to them
  if (teams.length > 0) {
    await transaction(async (trx) => {
      await TeamUser.query(trx).insert(
        teams.map((team) => ({
          teamId: team.id,
          userId: input.userId,
          userLevel: team.defaultUserLevel,
        })),
      );
      await recordMembersJoined({
        trx,
        // Argos adds them at sign-in, on their behalf.
        actor: { type: "argos", user: { id: input.userId } },
        memberships: teams.map((team) => ({
          teamId: team.id,
          userId: input.userId,
          level: team.defaultUserLevel,
        })),
        method: "sso",
      });
    });
  }
}

export async function getOrCreateUserAccountFromSaml(input: {
  email: string;
  teamAccount: Account;
  ssoSubject: string;
  /** The user of the session the SAML login completes in, if any. */
  signedInUserId: string | null;
  /** Whether that user confirmed linking their account to the team's SSO. */
  linkConfirmed: boolean;
}): Promise<
  | { type: "login"; account: Account; creation: boolean }
  | { type: "confirm-link" }
> {
  const email = sanitizeEmail(input.email);
  const now = new Date().toISOString();
  const domain = email.split("@")[1]?.toLowerCase();
  invariant(domain, `Invalid email domain: ${email}`);

  const teamId = input.teamAccount.teamId;
  invariant(teamId, "SAML is only available for team accounts");

  const [teamUser, team] = await Promise.all([
    TeamUser.query()
      .findOne({
        teamId: teamId,
        ssoSubject: input.ssoSubject,
      })
      .withGraphFetched("user.account"),
    Team.query()
      .select("id", "defaultUserLevel")
      .findById(teamId)
      .throwIfNotFound(),
  ]);

  if (teamUser) {
    await teamUser.$query().patch({ ssoVerifiedAt: now });
    return { type: "login", account: teamUser.user.account, creation: false };
  }

  return lockEmailProvisioning(email, async () => {
    const { user, account, creation } = await getOrCreateUserByVerifiedEmail(
      email,
      { assertedByTeamId: teamId },
    );
    // The IdP is configured by the team, so it vouches for whatever email its
    // admin wants: trusting it with an account that already exists would let any
    // team sign in as anyone. Such an account is only linked once its owner has
    // proven it is theirs — by confirming the link while signed in to it — or
    // when this team's SCIM created it and still provisions them as a member.
    if (
      !creation &&
      !(await checkIsScimProvisionedMember({ teamId, userId: user.id }))
    ) {
      if (user.id !== input.signedInUserId) {
        throw boom(
          403,
          `An Argos account already uses ${email}. Log in to it the way you usually do, then sign in with SAML again to link it.`,
          { code: "SAML_ACCOUNT_LINK_REQUIRED" },
        );
      }
      // Being signed in is not consent on its own: any page can send a
      // signed-in user through a team's IdP, and the callback page exchanges
      // the code without asking.
      if (!input.linkConfirmed) {
        return { type: "confirm-link" };
      }
    }

    await joinTeamFromSaml({
      team,
      email,
      userId: user.id,
      userCreated: creation,
      ssoSubject: input.ssoSubject,
      ssoVerifiedAt: now,
    });
    return { type: "login", account, creation };
  });
}

/**
 * Validate an account name, returning it normalized (the schema trims it).
 *
 * Checked here rather than left to the column: the `Account` model rejects an
 * oversized name as an Objection validation error, which nothing maps — Apollo
 * reports it as INTERNAL_SERVER_ERROR, Sentry pages on it, and the user is told
 * nothing they can act on. An `HTTPError` is what both API layers understand.
 */
export function parseAccountName(name: string): string {
  return parseName(AccountNameSchema, name);
}

/**
 * Validate a name a user gives a team. Stricter than `parseAccountName`, which
 * still serves names Argos takes from elsewhere, like a GitHub organization's
 * login.
 */
export function parseTeamName(name: string): string {
  return parseName(TeamNameSchema, name);
}

function parseName(schema: typeof AccountNameSchema, name: string): string {
  const parsed = schema.safeParse(name);
  if (!parsed.success) {
    throw boom(400, parsed.error.issues[0]?.message ?? "Invalid name.", {
      field: "name",
    });
  }
  return parsed.data;
}

export async function checkAccountSlug(slug: string, trx?: TransactionOrKnex) {
  if (RESERVED_SLUGS.includes(slug)) {
    throw new Error("Slug is reserved for internal usage");
  }
  const slugExists = await Account.query(trx).findOne({ slug });
  if (slugExists) {
    throw new Error("Slug is already used by another account");
  }
}

/**
 * Resolve a unique account slug by appending a number if needed.
 *
 * Pass `trx` when called from inside an open transaction to avoid
 * acquiring a second connection from the pool while one is held.
 */
export async function resolveAccountSlug(
  slug: string,
  index: number = 0,
  trx?: TransactionOrKnex,
): Promise<string> {
  const nextSlug = index ? `${slug}-${index}` : slug;
  try {
    await checkAccountSlug(nextSlug, trx);
  } catch {
    return resolveAccountSlug(slug, index + 1, trx);
  }

  return nextSlug;
}

export async function getOrCreateUserAccountFromGhAccount(input: {
  ghAccount: GithubAccount;
  attachToAccount: Account | null;
}): Promise<AccountAuthResult> {
  const { ghAccount, attachToAccount } = input;

  return getOrCreateUserAccountFromThirdParty({
    provider: "GitHub",
    model: ghAccount,
    attachToAccount,
    getEmail: (model) => model.email,
    getSlug: (model) => slugify(model.login),
    getName: (model) => model.name,
    getPotentialEmails: (model) => {
      invariant(model.emails, "GitHub account emails is required");
      return model.emails;
    },
    thirdPartyKey: { account: "githubAccountId" },
    errorCodes: {
      alreadyAttachedToArgosAccount: "GITHUB_ACCOUNT_ALREADY_ATTACHED",
      alreadyAttachedToThirdPartyAccount:
        "ARGOS_ACCOUNT_ALREADY_ATTACHED_TO_GITHUB",
      noVerifiedEmail: "GITHUB_NO_VERIFIED_EMAIL",
    },
  });
}

export async function getOrCreateUserAccountFromGitlabUser(input: {
  gitlabUser: GitlabUser;
  attachToAccount: Account | null;
}): Promise<AccountAuthResult> {
  const { gitlabUser, attachToAccount } = input;
  return getOrCreateUserAccountFromThirdParty({
    provider: "GitLab",
    model: gitlabUser,
    attachToAccount,
    getEmail: (model) => model.email,
    getSlug: (model) => model.username,
    getName: (model) => model.name,
    getPotentialEmails: (model) => [model.email],
    thirdPartyKey: { user: "gitlabUserId" },
    errorCodes: {
      alreadyAttachedToArgosAccount: "GITLAB_ACCOUNT_ALREADY_ATTACHED",
      alreadyAttachedToThirdPartyAccount:
        "ARGOS_ACCOUNT_ALREADY_ATTACHED_TO_GITLAB",
      noVerifiedEmail: "GITLAB_NO_VERIFIED_EMAIL",
    },
  });
}

export async function getOrCreateUserAccountFromGoogleUser(input: {
  googleUser: GoogleUser;
  attachToAccount: Account | null;
}): Promise<AccountAuthResult> {
  const { googleUser, attachToAccount } = input;
  return getOrCreateUserAccountFromThirdParty({
    provider: "Google",
    model: googleUser,
    attachToAccount,
    getEmail: (model) => {
      invariant(model.primaryEmail, "Expected primaryEmail to be defined");
      return model.primaryEmail;
    },
    getSlug: (model) => {
      invariant(model.primaryEmail, "Expected primaryEmail to be defined");
      const emailIdentifier = model.primaryEmail
        .toLocaleLowerCase()
        .split("@")[0];
      invariant(
        emailIdentifier,
        `Invalid email identifier: ${model.primaryEmail}`,
      );
      return emailIdentifier;
    },
    getName: (model) => model.name,
    getPotentialEmails: (model) => {
      invariant(model.emails, "Expected emails to be defined");
      return model.emails;
    },
    thirdPartyKey: { user: "googleUserId" },
    errorCodes: {
      alreadyAttachedToArgosAccount: "GOOGLE_ACCOUNT_ALREADY_ATTACHED",
      alreadyAttachedToThirdPartyAccount:
        "ARGOS_ACCOUNT_ALREADY_ATTACHED_TO_GOOGLE",
      noVerifiedEmail: "GOOGLE_NO_VERIFIED_EMAIL",
    },
  });
}

async function getOrCreateUserAccountFromThirdParty<
  TModel extends Model,
>(input: {
  provider: string;
  model: TModel;
  attachToAccount?: Account | null;
  getEmail: (model: TModel) => string | null;
  getSlug: (model: TModel) => string;
  getName: (model: TModel) => string | null;
  getPotentialEmails: (model: TModel) => string[];
  thirdPartyKey:
    | { user: "gitlabUserId" | "googleUserId" }
    | { account: "githubAccountId" };
  errorCodes: {
    alreadyAttachedToArgosAccount: ErrorCode;
    alreadyAttachedToThirdPartyAccount: ErrorCode;
    noVerifiedEmail: ErrorCode;
  };
}) {
  const {
    provider,
    model,
    attachToAccount,
    getEmail,
    getSlug,
    getName,
    getPotentialEmails,
    thirdPartyKey,
    errorCodes,
  } = input;

  const getThirdPartyValue = (user: User) => {
    if ("user" in thirdPartyKey) {
      return user[thirdPartyKey.user];
    }
    if ("account" in thirdPartyKey) {
      invariant(user.account, "Expected user.account to be defined");
      return user.account[thirdPartyKey.account];
    }
    assertNever(thirdPartyKey);
  };

  const rawEmail = getEmail(model);
  const email = rawEmail ? sanitizeEmail(rawEmail) : null;

  if (attachToAccount) {
    const [user, existingUser] = await Promise.all([
      attachToAccount.$relatedQuery("user").withGraphFetched("account"),
      (() => {
        const query = User.query().withGraphJoined("account");
        if ("user" in thirdPartyKey) {
          return query.findOne({ [thirdPartyKey.user]: model.id });
        }
        if ("account" in thirdPartyKey) {
          return query.findOne(`account.${thirdPartyKey.account}`, model.id);
        }
        assertNever(thirdPartyKey);
      })(),
    ]);
    invariant(user, "Expected attachToAccount to be a user account");

    if (existingUser) {
      if (user.id !== existingUser.id) {
        throw boom(
          400,
          `${provider} account is already attached to another Argos account.\nSee https://argos-ci.com/docs/learn/account-and-access/account-management#resolving-account-already-attached-issues for more information.`,
          { code: errorCodes.alreadyAttachedToArgosAccount },
        );
      }
    }

    const thirdPartyValue = getThirdPartyValue(user);

    if (thirdPartyValue && thirdPartyValue !== model.id) {
      throw boom(
        400,
        `Argos Account is already attached to another ${provider} account.`,
        { code: errorCodes.alreadyAttachedToThirdPartyAccount },
      );
    }

    if (thirdPartyValue !== model.id) {
      if ("user" in thirdPartyKey) {
        await user.$query().patch({ [thirdPartyKey.user]: model.id });
      } else if ("account" in thirdPartyKey) {
        await user.account
          .$query()
          .patch({ [thirdPartyKey.account]: model.id });
      } else {
        assertNever(thirdPartyKey);
      }
    }

    return { account: attachToAccount, creation: false };
  }

  const potentialEmails = getPotentialEmails(model).map(sanitizeEmail);
  const allEmails = Array.from(
    new Set([email, ...potentialEmails].filter((x) => x !== null)),
  );
  const existingUsers = await User.query()
    .withGraphFetched("[account, verifiedEmails]")
    .whereNull("deletedAt")
    .where((qb) => {
      if (allEmails.length) {
        qb.orWhereExists(
          User.relatedQuery("verifiedEmails").whereIn("email", allEmails),
        );
      }

      if ("user" in thirdPartyKey) {
        qb.orWhere(thirdPartyKey.user, model.id);
      } else if ("account" in thirdPartyKey) {
        qb.orWhereExists(
          Account.query()
            .whereRaw('accounts."userId" = users.id')
            .where(`accounts.${thirdPartyKey.account}`, model.id),
        );
      } else {
        assertNever(thirdPartyKey);
      }
    });

  const existingUser = (() => {
    // If we match multiple accounts, it means that another
    // user has the same email or id
    // In this case we don't update anything and choose the one with gitLabUserId
    if (existingUsers.length > 1) {
      // If we have a user with the same id, we return the account.
      const userWithId = existingUsers.find(
        (u) => getThirdPartyValue(u) === model.id,
      );
      if (userWithId) {
        return userWithId;
      }

      // Then choose the user by order of potential emails
      const userWithEmail = allEmails.reduce<
        (typeof existingUsers)[number] | null
      >((acc, email) => {
        return (
          acc ??
          existingUsers.find((user) => {
            return user.verifiedEmails.some(
              (userEmail) => userEmail.email === email,
            );
          }) ??
          null
        );
      }, null);

      invariant(userWithEmail, "A user should be found");
      return userWithEmail;
    }

    return existingUsers[0];
  })();

  if (existingUser) {
    await transaction(async (trx) => {
      let primaryEmail = existingUser.email;
      if (!primaryEmail && email) {
        await releaseUnverifiedPrimaryEmail({ trx, email });
        const claimed = await claimEmail({
          trx,
          email,
          userId: existingUser.id,
          verified: true,
        });
        if (claimed) {
          primaryEmail = email;
          await acceptAllInvitesForEmail({
            trx,
            email,
            userId: existingUser.id,
          });
        }
      }

      // Either update the id or the email if needed
      const userData = getPartialModelUpdate(existingUser, {
        email: primaryEmail,
        deletedAt: null,
        ...("user" in thirdPartyKey ? { [thirdPartyKey.user]: model.id } : {}),
      });

      const accountData = getPartialModelUpdate(
        existingUser.account,
        "account" in thirdPartyKey ? { [thirdPartyKey.account]: model.id } : {},
      );

      await Promise.all([
        accountData
          ? existingUser.account.$clone().$query(trx).patch(accountData)
          : null,
        userData ? existingUser.$clone().$query(trx).patch(userData) : null,
      ]);
    });

    return { account: existingUser.account, creation: false };
  }

  if (!email) {
    throw boom(
      400,
      `No verified email could be found on the ${provider} account`,
      {
        code: errorCodes.noVerifiedEmail,
      },
    );
  }

  const slug = getSlug(model).toLowerCase();
  invariant(slug, `Invalid slug: ${slug}`);

  const { account } = await createAccount({
    email,
    slug,
    emailVerified: true,
    userData: "user" in thirdPartyKey ? { [thirdPartyKey.user]: model.id } : {},
    accountData: {
      name: getName(model),
      ...("account" in thirdPartyKey
        ? { [thirdPartyKey.account]: model.id }
        : {}),
    },
  });

  return { account, creation: true };
}

/**
 * Create a new user account, accepting the invites pending for its email once
 * it is verified.
 */
async function createAccount(args: {
  email: string;
  slug: string;
  emailVerified: boolean;
  accountData?: PartialModelRow<Account> | undefined;
  userData?: PartialModelRow<User>;
}) {
  const email = sanitizeEmail(args.email);
  const slug = await resolveAccountSlug(slugify(args.slug));
  const { emailVerified } = args;
  const { account, user } = await transaction(async (trx) => {
    await releaseUnverifiedPrimaryEmail({ trx, email });
    const userData: PartialModelRow<User> = { email, ...args.userData };
    const user = await User.query(trx).insertAndFetch(userData);

    const accountData: PartialModelRow<Account> = {
      userId: user.id,
      slug,
      ...args.accountData,
    };
    const [account, claimed] = await Promise.all([
      Account.query(trx).insertAndFetch(accountData),
      claimEmail({ trx, email, userId: user.id, verified: emailVerified }),
    ]);
    invariant(claimed, `Email ${email} is already verified on another user`);
    return { account, user };
  });

  await Promise.all([
    emailVerified ? acceptAllInvitesForEmail({ email, userId: user.id }) : null,
    sendNotification({
      type: "welcome",
      data: {},
      recipients: [user.id],
    }),
  ]);

  return { account, user };
}

/**
 * Accept all team invites for the given email, or only those of `teamId`.
 */
async function acceptAllInvitesForEmail(input: {
  email: string;
  userId: string;
  teamId?: string;
  trx?: TransactionOrKnex;
}) {
  const pendingInvites = (trx?: TransactionOrKnex) => {
    const query = TeamInvite.query(trx)
      .whereRaw(`"expiresAt" > now()`)
      .where("email", input.email);
    return input.teamId ? query.where("teamId", input.teamId) : query;
  };
  const teamInvites = await pendingInvites(input.trx);

  if (teamInvites.length === 0) {
    return;
  }

  await transaction(input.trx, async (trx) => {
    await Promise.all([
      // Add the user to all teams he was invited to.
      ...teamInvites.map((invite) =>
        TeamUser.query(trx).insert({
          teamId: invite.teamId,
          userId: input.userId,
          userLevel: invite.userLevel,
        }),
      ),
      // Delete all the invites as they have been accepted.
      pendingInvites(trx).delete(),
    ]);
    await recordMembersJoined({
      trx,
      // Argos adds them at sign-in, on their behalf.
      actor: { type: "argos", user: { id: input.userId } },
      memberships: teamInvites.map((invite) => ({
        teamId: invite.teamId,
        userId: input.userId,
        level: invite.userLevel,
      })),
      method: "invite",
    });
  });
}

/**
 * Request an account creation from email.
 */
export async function requestEmailSignup(args: {
  email: string;
  requestLocation: RequestLocation | null;
}): Promise<void> {
  const { requestLocation } = args;
  const email = sanitizeEmail(args.email);
  const user = await findUserByVerifiedEmail(email);

  const code = await generateAuthEmailCode(email);

  if (user) {
    await sendEmailTemplate({
      template: "signup_signin_verification",
      data: {
        code,
        location: requestLocation,
        name: user.account.displayName,
      },
      to: [email],
    });
  } else {
    await sendEmailTemplate({
      template: "signup_verification",
      data: {
        code,
        location: requestLocation,
      },
      to: [email],
    });
  }
}

/**
 * Request to sign in from email.
 */
export async function requestEmailSignin(args: {
  email: string;
  requestLocation: RequestLocation | null;
}): Promise<void> {
  const { requestLocation } = args;
  const email = sanitizeEmail(args.email);
  const user = await findUserByVerifiedEmail(email);

  if (!user) {
    await sendEmailTemplate({
      template: "signin_attempt",
      data: {
        location: requestLocation,
        email,
      },
      to: [email],
    });
    return;
  }

  const code = await generateAuthEmailCode(email);

  await sendEmailTemplate({
    template: "signin_verification",
    data: {
      code,
      location: requestLocation,
      name: user.account.displayName,
    },
    to: [email],
  });
}

/**
 * Authenticate a user with an email.
 * - Either login the user if the account exists
 * - Or create a new account if it doesn't
 */
export async function authenticateWithEmail(args: {
  email: string;
  code: string;
}): Promise<{
  account: Account;
  creation: boolean;
}> {
  const { code } = args;
  const email = sanitizeEmail(args.email);

  const { valid, locked, remainingTime } = await verifyAuthEmailCode({
    email,
    code,
  });

  if (locked) {
    const remainingMinutes = Math.ceil((remainingTime ?? 0) / (1000 * 60));
    const minuteMessage =
      remainingMinutes > 0
        ? `Try again in ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}.`
        : "Try again in a few seconds.";
    throw boom(429, `Account temporarily locked. ${minuteMessage}`, {
      code: "ACCOUNT_LOCKED",
    });
  }

  if (!valid) {
    throw boom(400, `Invalid email verification code`, {
      code: "INVALID_EMAIL_VERIFICATION_CODE",
    });
  }

  const { account, creation } = await getOrCreateUserByVerifiedEmail(email);
  return { account, creation };
}
