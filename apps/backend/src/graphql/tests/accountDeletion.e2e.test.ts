import { addHours } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import {
  Account,
  Build,
  ClosedAccount,
  Project,
  ProjectToken,
  Subscription,
  Team,
  TeamUser,
  User,
  UserPasskey,
} from "@/database/models";
import { createPasskeys } from "@/database/seeds";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import { purgeDeletedProjects } from "@/project/purge";
import { getRedisClient } from "@/util/redis/client";
import { setupRedis } from "@/util/redis/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

setupRedis();

async function seedDeletionToken(input: { token: string; accountId: string }) {
  const redis = await getRedisClient();
  await redis.set(
    `account_deletion:${hashToken(input.token)}`,
    input.accountId,
    { expiration: { type: "PX", value: 60 * 1000 } },
  );
}

async function getStoredDeletionToken(token: string) {
  const redis = await getRedisClient();
  return redis.get(`account_deletion:${hashToken(token)}`);
}

describe("GraphQL requestAccountDeletion", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("requires authentication", async () => {
    const userAccount = await factory.UserAccount.create();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      null,
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation RequestAccountDeletion($input: RequestAccountDeletionInput!) {
            requestAccountDeletion(input: $input)
          }
        `,
        variables: { input: { accountId: userAccount.id } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
  });

  it("rejects a team account", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const teamAccount = await factory.TeamAccount.create();
    await factory.TeamUser.create({
      teamId: teamAccount.teamId!,
      userId: userAccount.userId!,
      userLevel: "owner",
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation RequestAccountDeletion($input: RequestAccountDeletionInput!) {
            requestAccountDeletion(input: $input)
          }
        `,
        variables: { input: { accountId: teamAccount.id } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].message).toMatch(/only available for user/i);
  });

  it("rejects when the user is not an admin of the account", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const otherUserAccount = await factory.UserAccount.create();

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation RequestAccountDeletion($input: RequestAccountDeletionInput!) {
            requestAccountDeletion(input: $input)
          }
        `,
        variables: { input: { accountId: otherUserAccount.id } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
  });

  it("succeeds and leaves the account intact", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation RequestAccountDeletion($input: RequestAccountDeletionInput!) {
            requestAccountDeletion(input: $input)
          }
        `,
        variables: { input: { accountId: userAccount.id } },
      });

    expectNoGraphQLError(res);
    expect(res.body.data.requestAccountDeletion).toBe(true);

    // Account must not be deleted yet — deletion only happens on confirmation.
    const stillThere = await Account.query().findById(userAccount.id);
    expect(stillThere).toBeDefined();
    const user = await User.query().findById(userAccount.userId!);
    expect(user?.deletedAt).toBeNull();
  });
});

describe("GraphQL confirmAccountDeletion", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("requires authentication", async () => {
    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      null,
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "any-token" } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.code).toBe("UNAUTHENTICATED");
  });

  it("rejects an invalid token with ACCOUNT_DELETION_TOKEN_INVALID", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "never-issued" } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.argosErrorCode).toBe(
      "ACCOUNT_DELETION_TOKEN_INVALID",
    );

    // Account must remain intact when confirmation fails.
    const stillThere = await Account.query().findById(userAccount.id);
    expect(stillThere).toBeDefined();
  });

  it("rejects a token bound to a different account", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const victimAccount = await factory.UserAccount.create();

    await seedDeletionToken({
      token: "victim-token",
      accountId: victimAccount.id,
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "victim-token" } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.argosErrorCode).toBe(
      "ACCOUNT_DELETION_TOKEN_INVALID",
    );

    // Neither account should be deleted.
    const attackerStillThere = await Account.query().findById(userAccount.id);
    expect(attackerStillThere).toBeDefined();
    const victimStillThere = await Account.query().findById(victimAccount.id);
    expect(victimStillThere).toBeDefined();

    // The victim's token must remain consumable by the legitimate owner.
    expect(await getStoredDeletionToken("victim-token")).toBe(victimAccount.id);
  });

  it("deletes the account when the token is valid", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");

    const project = await factory.Project.create({
      accountId: userAccount.id,
    });
    const bucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
    });
    const build = await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: bucket.id,
    });

    // A passkey outlives the `users` row, which is only soft-deleted, so the
    // table's ON DELETE CASCADE never fires — deletion has to remove it
    // explicitly or the credential keeps signing in to a deleted account.
    await createPasskeys({
      userId: userAccount.userId!,
      names: ["1Password"],
      keyPrefix: "deletion-",
    });

    await seedDeletionToken({
      token: "good-token",
      accountId: userAccount.id,
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "good-token" } },
      });

    expectNoGraphQLError(res);
    expect(res.body.data.confirmAccountDeletion).toBe(true);

    // Closed at once, and emptied: the purge deletes the row once its projects
    // are gone.
    const account = await Account.query()
      .findById(userAccount.id)
      .throwIfNotFound();
    expect(account.deletedAt).not.toBeNull();
    expect(account.slug).toBe(`deleted-user-${userAccount.userId}`);
    await expect(Project.query().findById(project.id)).resolves.toMatchObject({
      deletedAt: expect.anything(),
    });
    const user = await User.query().findById(userAccount.userId!);
    expect(user?.deletedAt).not.toBeNull();
    expect(user?.email).toBeNull();

    // What the law makes Argos keep outlives the deletion.
    invariant(userAccount.user, "userAccount has no user");
    expect(await ClosedAccount.query()).toEqual([
      expect.objectContaining({
        accountId: userAccount.id,
        userId: userAccount.userId,
        reason: "requested",
        emails: [userAccount.user.email],
        logins: expect.objectContaining({ slug: userAccount.slug }),
      }),
    ]);

    await purgeDeletedProjects(addHours(new Date(), 2));
    await expect(Build.query().findById(build.id)).resolves.toBeUndefined();
    await expect(Project.query().findById(project.id)).resolves.toBeUndefined();
    await expect(
      Account.query().findById(userAccount.id),
    ).resolves.toBeUndefined();

    // Every credential has to go, not just the ones the FK reaches.
    const passkeys = await UserPasskey.query().where(
      "userId",
      userAccount.userId!,
    );
    expect(passkeys).toEqual([]);

    // Token must be consumed after a successful deletion.
    expect(await getStoredDeletionToken("good-token")).toBeNull();
  });

  it("deletes a user who started a team's Stripe subscription", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const { user, userId } = userAccount;
    invariant(user && userId, "userAccount has no user");
    const coOwnerAccount = await factory.UserAccount.create();
    invariant(coOwnerAccount.userId, "coOwnerAccount has no user");
    const teamAccount = await factory.TeamAccount.create();
    invariant(teamAccount.teamId, "teamAccount has no team");

    await factory.TeamUser.createMany(2, [
      { teamId: teamAccount.teamId, userId, userLevel: "owner" },
      {
        teamId: teamAccount.teamId,
        userId: coOwnerAccount.userId,
        userLevel: "owner",
      },
    ]);
    // `check_stripe_fields` rejects a Stripe subscription without a
    // subscriber, so it keeps pointing at the user, who is only soft-deleted.
    const subscription = await factory.Subscription.create({
      accountId: teamAccount.id,
      provider: "stripe",
      stripeSubscriptionId: "sub_started_by_user",
      subscriberId: userId,
    });

    await seedDeletionToken({
      token: "subscriber-token",
      accountId: userAccount.id,
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user, account: userAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "subscriber-token" } },
      });

    expectNoGraphQLError(res);
    expect(res.body.data.confirmAccountDeletion).toBe(true);

    // The team, now in the co-owner's hands, keeps its subscription.
    await expect(
      Subscription.query().findById(subscription.id),
    ).resolves.toBeDefined();
  });

  it("rejects reuse of an already-consumed token", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");

    await seedDeletionToken({
      token: "single-use",
      accountId: userAccount.id,
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: userAccount },
    );

    const firstRes = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "single-use" } },
      });
    expectNoGraphQLError(firstRes);

    const secondRes = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "single-use" } },
      });

    expect(secondRes.body.errors).toHaveLength(1);
    expect(secondRes.body.errors[0].extensions.argosErrorCode).toBe(
      "ACCOUNT_DELETION_TOKEN_INVALID",
    );
  });

  it("rejects a token when the authenticated context is a team", async () => {
    const userAccount = await factory.UserAccount.create();
    await userAccount.$fetchGraph("user");
    const teamAccount = await factory.TeamAccount.create();
    await factory.TeamUser.create({
      teamId: teamAccount.teamId!,
      userId: userAccount.userId!,
      userLevel: "owner",
    });

    await seedDeletionToken({
      token: "team-context",
      accountId: userAccount.id,
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user: userAccount.user!, account: teamAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation ConfirmAccountDeletion($input: ConfirmAccountDeletionInput!) {
            confirmAccountDeletion(input: $input)
          }
        `,
        variables: { input: { token: "team-context" } },
      });

    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
  });
});

describe("GraphQL deleteTeam", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("closes the team, keeping its identity record", async () => {
    const ownerAccount = await factory.UserAccount.create();
    const { user } = await ownerAccount.$fetchGraph("user");
    invariant(user, "ownerAccount has no user");
    const teamAccount = await factory.TeamAccount.create();
    invariant(teamAccount.teamId, "teamAccount has no team");
    await factory.TeamUser.create({
      teamId: teamAccount.teamId,
      userId: user.id,
      userLevel: "owner",
    });
    const project = await factory.Project.create({
      accountId: teamAccount.id,
    });
    const { projectToken } = await factory.createProjectToken({
      projects: [project],
    });

    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      { user, account: ownerAccount },
    );

    const res = await request(app)
      .post("/graphql")
      .send({
        query: `
          mutation DeleteTeam($input: DeleteTeamInput!) {
            deleteTeam(input: $input)
          }
        `,
        variables: { input: { accountId: teamAccount.id } },
      });

    expectNoGraphQLError(res);
    // Nobody reaches the team any more, and nothing it set up runs.
    await expect(
      TeamUser.query().where("teamId", teamAccount.teamId),
    ).resolves.toEqual([]);
    await expect(
      ProjectToken.query().findById(projectToken.id),
    ).resolves.toBeUndefined();
    await expect(Project.query().findById(project.id)).resolves.toMatchObject({
      deletedAt: expect.anything(),
    });
    expect(await ClosedAccount.query()).toEqual([
      expect.objectContaining({
        accountId: teamAccount.id,
        userId: null,
        ownerIds: [user.id],
        reason: "requested",
        name: teamAccount.name,
        logins: expect.objectContaining({ slug: teamAccount.slug }),
      }),
    ]);

    await purgeDeletedProjects(addHours(new Date(), 2));
    await expect(Project.query().findById(project.id)).resolves.toBeUndefined();
    await expect(
      Account.query().findById(teamAccount.id),
    ).resolves.toBeUndefined();
    await expect(
      Team.query().findById(teamAccount.teamId),
    ).resolves.toBeUndefined();
    // What the law makes Argos keep outlives the purge too.
    await expect(ClosedAccount.query()).resolves.toHaveLength(1);
  });
});
