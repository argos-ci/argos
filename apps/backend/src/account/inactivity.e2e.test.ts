import { addDays, addMonths } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import {
  Account,
  ClosedAccount,
  NotificationWorkflow,
  User,
  UserSession,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { processInactiveAccounts } from "./inactivity";

/** A moment when everything the fixtures create is 25 months old. */
const now = addMonths(new Date(), 25);

async function getWarnings() {
  return NotificationWorkflow.query()
    .where("type", "account_inactivity")
    .withGraphFetched("recipients")
    .orderBy("id");
}

async function getWarnedAccountIds() {
  const accounts = await Account.query()
    .whereNotNull("inactivityWarnedAt")
    .orderBy("id");
  return accounts.map((account) => account.id);
}

async function createUserAccount() {
  const account = await factory.UserAccount.create();
  invariant(account.userId, "A user account has a user");
  return { account, userId: account.userId };
}

async function createTeam(
  members: { userId: string; userLevel: "owner" | "member" }[],
) {
  const account = await factory.TeamAccount.create();
  invariant(account.teamId, "A team account has a team");
  const { teamId } = account;
  await factory.TeamUser.createMany(
    members.length,
    members.map((member) => ({ teamId, ...member })),
  );
  return account;
}

async function signIn(userId: string, at: Date) {
  await UserSession.query().insert({
    userId,
    tokenHash: `token-${userId}`,
    lastSeenAt: at.toISOString(),
    expiresAt: addDays(at, 90).toISOString(),
  });
}

const test = base.extend<{ db: void }>({
  db: [
    async ({}, use) => {
      await setupDatabase();
      await use();
    },
    { auto: true },
  ],
});

describe("processInactiveAccounts", () => {
  test("warns an inactive account, then deletes it after the notice", async () => {
    const { account, userId } = await createUserAccount();
    const { email } = await User.query().findById(userId).throwIfNotFound();

    await processInactiveAccounts(now);

    const [warning, ...others] = await getWarnings();
    expect(others).toHaveLength(0);
    invariant(warning?.recipients, "The warning has recipients");
    expect(warning.data).toEqual({
      accountType: "user",
      accountSlug: account.slug,
      accountName: account.name,
      deleteAt: addDays(now, 30).toISOString(),
    });
    expect(warning.recipients.map((recipient) => recipient.userId)).toEqual([
      userId,
    ]);

    await processInactiveAccounts(addDays(now, 29));
    expect(await getWarnings()).toHaveLength(1);
    const kept = await User.query().findById(userId).throwIfNotFound();
    expect(kept.deletedAt).toBeNull();

    await processInactiveAccounts(addDays(now, 30));
    const deleted = await User.query().findById(userId).throwIfNotFound();
    expect(deleted.deletedAt).not.toBeNull();
    expect(await ClosedAccount.query()).toEqual([
      expect.objectContaining({
        accountId: account.id,
        userId,
        reason: "inactive",
        name: account.name,
        emails: [email],
        logins: expect.objectContaining({ slug: account.slug }),
      }),
    ]);
  });

  test("keeps an account used after the warning, and warns it again later", async () => {
    const { userId } = await createUserAccount();

    await processInactiveAccounts(now);
    await signIn(userId, addDays(now, 1));
    await processInactiveAccounts(addDays(now, 30));

    const user = await User.query().findById(userId).throwIfNotFound();
    expect(user.deletedAt).toBeNull();
    expect(await getWarnings()).toHaveLength(1);

    await processInactiveAccounts(addMonths(now, 24));
    expect(await getWarnings()).toHaveLength(2);
  });

  test("keeps the accounts still in use", async () => {
    // Its projects still receive builds.
    const building = await createUserAccount();
    const project = await factory.Project.create({
      accountId: building.account.id,
    });
    const bucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
    });
    await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: bucket.id,
      createdAt: addMonths(now, -1).toISOString(),
    });

    // A paid contract is running: the team and its owner stay.
    const payingOwner = await createUserAccount();
    const paying = await createTeam([
      { userId: payingOwner.userId, userLevel: "owner" },
    ]);
    await factory.Subscription.create({ accountId: paying.id });

    // A member signs in: the team and its owner stay, an idle member goes.
    const activeMember = await createUserAccount();
    const idleOwner = await createUserAccount();
    const idleMember = await createUserAccount();
    await createTeam([
      { userId: activeMember.userId, userLevel: "member" },
      { userId: idleOwner.userId, userLevel: "owner" },
      { userId: idleMember.userId, userLevel: "member" },
    ]);
    await signIn(activeMember.userId, now);

    await processInactiveAccounts(now);

    expect(await getWarnedAccountIds()).toEqual([idleMember.account.id]);
  });

  test("deletes an inactive team before its owner", async () => {
    const owner = await createUserAccount();
    const team = await createTeam([
      { userId: owner.userId, userLevel: "owner" },
    ]);
    await factory.Project.create({ accountId: team.id });

    await processInactiveAccounts(now);
    const warnings = await getWarnings();
    expect(warnings.map((warning) => warning.data)).toEqual([
      expect.objectContaining({ accountType: "team", accountSlug: team.slug }),
      expect.objectContaining({ accountType: "user" }),
    ]);

    await processInactiveAccounts(addDays(now, 30));

    const closedTeam = await Account.query()
      .findById(team.id)
      .throwIfNotFound();
    expect(closedTeam.deletedAt).not.toBeNull();
    const user = await User.query().findById(owner.userId).throwIfNotFound();
    expect(user.deletedAt).not.toBeNull();
    const closed = await ClosedAccount.query().orderBy("id");
    expect(closed).toEqual([
      expect.objectContaining({
        accountId: team.id,
        userId: null,
        ownerIds: [owner.userId],
        reason: "inactive",
      }),
      expect.objectContaining({
        accountId: owner.account.id,
        reason: "inactive",
      }),
    ]);
  });
});
