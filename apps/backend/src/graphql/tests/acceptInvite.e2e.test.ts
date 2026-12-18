import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { describe, expect, test } from "vitest";

import { generateAuthEmailCode } from "@/auth/email";
import { knex } from "@/database/knex";
import {
  type Account,
  Team,
  TeamInvite,
  TeamUser,
  type User,
  UserEmail,
  UserSession,
} from "@/database/models";
import { authenticateWithEmail } from "@/database/services/account";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const EMAIL = "jane@acme.com";

const withInvite = test.extend<{
  teamAccount: Account;
  invite: TeamInvite;
  holderId: string;
  viewer: { user: User; account: Account };
}>({
  teamAccount: async ({}, use) => {
    await setupDatabase();
    await use(await factory.TeamAccount.create());
  },
  invite: async ({ teamAccount }, use) => {
    invariant(teamAccount.teamId, "team account has no team");
    await use(
      await factory.TeamInvite.create({
        teamId: teamAccount.teamId,
        email: EMAIL,
      }),
    );
  },
  holderId: async ({ teamAccount: _teamAccount }, use) => {
    const { userId } = await factory.UserAccount.create();
    invariant(userId, "user account has no user");
    await use(userId);
  },
  viewer: async ({ teamAccount: _teamAccount }, use) => {
    const account = await factory.UserAccount.create();
    await account.$fetchGraph("user");
    invariant(account.user, "user not fetched");
    await use({ user: account.user, account });
  },
});

async function acceptInvite(
  invite: TeamInvite,
  auth: { user: User; account: Account } | null,
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    auth,
  );
  const res = await request(app)
    .post("/graphql")
    .send({
      query: `
        mutation AcceptInvite($secret: String!) {
          acceptInvite(secret: $secret) {
            team {
              id
            }
          }
        }
      `,
      variables: { secret: invite.secret },
    });
  expectNoGraphQLError(res);
  expect(res.status).toBe(200);
}

async function expectOnlyMemberAndSession(teamId: string, userId: string) {
  const teamUsers = await TeamUser.query().where({ teamId });
  expect(teamUsers.map((teamUser) => teamUser.userId)).toEqual([userId]);
  const sessions = await UserSession.query();
  expect(sessions.map((session) => session.userId)).toEqual([userId]);
}

describe("acceptInvite signed out", () => {
  withInvite(
    "signs in the user holding the email verified",
    async ({ invite, holderId }) => {
      await factory.UserEmail.create({
        userId: holderId,
        email: EMAIL,
        verified: true,
      });

      await acceptInvite(invite, null);

      await expectOnlyMemberAndSession(invite.teamId, holderId);
    },
  );

  withInvite(
    "creates an account rather than sign in the user holding the email unverified",
    async ({ invite, holderId }) => {
      await factory.UserEmail.create({
        userId: holderId,
        email: EMAIL,
        verified: false,
      });

      await acceptInvite(invite, null);

      const userEmail = await UserEmail.query().findById(EMAIL);
      invariant(userEmail, "email not found");
      expect(userEmail.verified).toBe(true);
      expect(userEmail.userId).not.toBe(holderId);
      await expectOnlyMemberAndSession(invite.teamId, userEmail.userId);
    },
  );
});

describe("acceptInvite signed in", () => {
  withInvite(
    "adds the user to the team without giving them the invited email",
    async ({ invite, viewer }) => {
      await acceptInvite(invite, viewer);

      const teamUsers = await TeamUser.query().where({ teamId: invite.teamId });
      expect(teamUsers.map((teamUser) => teamUser.userId)).toEqual([
        viewer.user.id,
      ]);
      expect(await TeamInvite.query()).toHaveLength(0);
      expect(await UserEmail.query().findById(EMAIL)).toBeUndefined();
      const { account } = await authenticateWithEmail({
        email: EMAIL,
        code: await generateAuthEmailCode(EMAIL),
      });
      expect(account.userId).not.toBe(viewer.user.id);
    },
  );
});

describe("acceptTeamInvite", () => {
  withInvite(
    "deletes the pending invites of the user joining through the team link",
    async ({ teamAccount, invite, viewer }) => {
      invariant(teamAccount.teamId, "team account has no team");
      const inviteSecret = Team.generateInviteSecret();
      await Promise.all([
        Team.query().findById(teamAccount.teamId).patch({ inviteSecret }),
        factory.UserEmail.create({
          userId: viewer.user.id,
          email: EMAIL,
          verified: true,
        }),
      ]);

      const app = await createApolloServerApp(
        apolloServer,
        createApolloMiddleware,
        viewer,
      );
      const res = await request(app)
        .post("/graphql")
        .send({
          query: `
            mutation AcceptTeamInvite($secret: String!) {
              acceptTeamInvite(secret: $secret) {
                id
              }
            }
          `,
          variables: { secret: inviteSecret },
        });
      expectNoGraphQLError(res);

      const teamUsers = await TeamUser.query().where({ teamId: invite.teamId });
      expect(teamUsers.map((teamUser) => teamUser.userId)).toEqual([
        viewer.user.id,
      ]);
      expect(await TeamInvite.query()).toHaveLength(0);
    },
  );
});

describe("invite secrets", () => {
  withInvite(
    "refuses the encrypted secrets as stored in the database",
    async ({ teamAccount, invite }) => {
      invariant(teamAccount.teamId, "team account has no team");
      await Team.query()
        .findById(teamAccount.teamId)
        .patch({ inviteSecret: Team.generateInviteSecret() });
      const [storedInvite, storedTeam] = await Promise.all([
        knex("team_invites")
          .where({ teamId: invite.teamId, email: invite.email })
          .first<{ secret: string }>("secret"),
        knex("teams")
          .where({ id: teamAccount.teamId })
          .first<{ inviteSecret: string }>("inviteSecret"),
      ]);
      expect(storedInvite.secret).not.toBe(invite.secret);

      const app = await createApolloServerApp(
        apolloServer,
        createApolloMiddleware,
        null,
      );
      const res = await request(app)
        .post("/graphql")
        .send({
          query: `
            query ($invite: String!, $team: String!) {
              invite(secret: $invite) { email }
              teamInvite(secret: $team) { id }
            }
          `,
          variables: {
            invite: storedInvite.secret,
            team: storedTeam.inviteSecret,
          },
        });
      expectNoGraphQLError(res);
      expect(res.body.data).toEqual({ invite: null, teamInvite: null });
    },
  );
});
