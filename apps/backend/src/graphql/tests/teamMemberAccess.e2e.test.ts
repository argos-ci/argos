import { randomUUID } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { describe, expect, test } from "vitest";

import { getAuthPayloadFromOAuthAccessToken } from "@/auth/oauth-access-token";
import { getAuthPayloadFromUserAccessToken } from "@/auth/user-access-token";
import {
  OAuthGrant,
  OAuthGrantAccount,
  UserAccessToken,
  UserAccessTokenScope,
  type Account,
} from "@/database/models";
import { createOAuthClient } from "@/database/seeds";
import { hashToken } from "@/database/services/crypto";
import { factory, setupDatabase } from "@/database/testing";
import { issueTokens } from "@/oauth/tokens";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const MemberAccessQuery = `
  query TeamMemberAccess($slug: String!) {
    account(slug: $slug) {
      ... on Team {
        memberAccessTokens {
          id
          user {
            id
          }
        }
        memberAuthorizedApps {
          id
          client {
            name
          }
          user {
            id
          }
        }
      }
    }
  }
`;

const RevokeTokenMutation = `
  mutation RevokeTeamMemberAccessToken($input: RevokeTeamMemberAccessTokenInput!) {
    revokeTeamMemberAccessToken(input: $input)
  }
`;

const RevokeAppMutation = `
  mutation RevokeTeamMemberAuthorizedApp($input: RevokeTeamMemberAuthorizedAppInput!) {
    revokeTeamMemberAuthorizedApp(input: $input)
  }
`;

async function createUser() {
  const account = await factory.UserAccount.create();
  await account.$fetchGraph("user");
  invariant(account.user, "user not fetched");
  return { account, user: account.user };
}

type Viewer = Awaited<ReturnType<typeof createUser>>;

async function addToTeam(
  team: Account,
  viewer: Viewer,
  userLevel: "owner" | "member",
) {
  invariant(team.teamId, "team account has no team");
  await factory.TeamUser.create({
    teamId: team.teamId,
    userId: viewer.user.id,
    userLevel,
  });
}

/** A personal access token reaching `accounts`, with its clear value. */
async function createAccessToken(viewer: Viewer, accounts: Account[]) {
  const value = UserAccessToken.generateToken();
  const token = await factory.UserAccessToken.create({
    userId: viewer.user.id,
    token: hashToken(value),
  });
  await UserAccessTokenScope.query().insert(
    accounts.map((account) => ({
      userAccessTokenId: token.id,
      accountId: account.id,
    })),
  );
  return { token, value };
}

/** An application authorized on `accounts`, with a live access token. */
async function createAuthorizedApp(viewer: Viewer, accounts: Account[]) {
  const client = await createOAuthClient({
    clientId: `test-app-${randomUUID()}`,
    clientName: "Test App",
    redirectUris: ["http://localhost/callback"],
  });
  const grant = await OAuthGrant.query().insertAndFetch({
    userId: viewer.user.id,
    oauthClientId: client.id,
    scopes: ["profile"],
    lastUsedAt: null,
    revokedAt: null,
  });
  await OAuthGrantAccount.query().insert(
    accounts.map((account) => ({
      oauthGrantId: grant.id,
      accountId: account.id,
    })),
  );
  const { accessToken } = await issueTokens({
    grantId: grant.id,
    scopes: ["profile"],
    resource: null,
  });
  return { grant, accessToken };
}

async function sendAs(
  viewer: Viewer,
  query: string,
  variables: Record<string, unknown>,
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    viewer,
  );
  return request(app).post("/graphql").send({ query, variables });
}

const withTeam = test.extend<{
  team: Account;
  owner: Viewer;
  member: Viewer;
}>({
  team: async ({}, use) => {
    await setupDatabase();
    await use(await factory.TeamAccount.create());
  },
  owner: async ({ team }, use) => {
    const owner = await createUser();
    await addToTeam(team, owner, "owner");
    await use(owner);
  },
  member: async ({ team }, use) => {
    const member = await createUser();
    await addToTeam(team, member, "member");
    await use(member);
  },
});

describe("GraphQL team member access", () => {
  withTeam(
    "lists the tokens and applications of members that reach the team, to its administrators only",
    async ({ team, owner, member }) => {
      const reaching = await createAccessToken(member, [team, member.account]);
      await createAccessToken(member, [member.account]);
      const app = await createAuthorizedApp(member, [team]);
      const revokedApp = await createAuthorizedApp(member, [team]);
      await OAuthGrant.query()
        .findById(revokedApp.grant.id)
        .patch({ revokedAt: new Date().toISOString() });
      // A former member's credentials keep the team in their scope but no
      // longer reach it.
      const former = await createUser();
      await createAccessToken(former, [team]);
      await createAuthorizedApp(former, [team]);

      const asOwner = await sendAs(owner, MemberAccessQuery, {
        slug: team.slug,
      });
      expectNoGraphQLError(asOwner);
      expect(asOwner.body.data.account).toEqual({
        memberAccessTokens: [
          { id: reaching.token.id, user: { id: member.account.id } },
        ],
        memberAuthorizedApps: [
          {
            id: app.grant.id,
            client: { name: "Test App" },
            user: { id: member.account.id },
          },
        ],
      });

      const asMember = await sendAs(member, MemberAccessQuery, {
        slug: team.slug,
      });
      expectNoGraphQLError(asMember);
      expect(asMember.body.data.account).toEqual({
        memberAccessTokens: null,
        memberAuthorizedApps: null,
      });
    },
  );

  withTeam(
    "revoking a token takes the team out of its scope and keeps the member's other accounts",
    async ({ team, owner, member }) => {
      const shared = await createAccessToken(member, [team, member.account]);
      const teamOnly = await createAccessToken(member, [team]);

      for (const { token } of [shared, teamOnly]) {
        const res = await sendAs(owner, RevokeTokenMutation, {
          input: { teamAccountId: team.id, id: token.id },
        });
        expectNoGraphQLError(res);
        expect(res.body.data.revokeTeamMemberAccessToken).toBe(token.id);
      }

      const auth = await getAuthPayloadFromUserAccessToken(shared.value);
      expect(auth.scope.map((account) => account.id)).toEqual([
        member.account.id,
      ]);
      // Left without any account, the token is deleted.
      expect(await UserAccessToken.query().findById(teamOnly.token.id)).toBe(
        undefined,
      );
      await expect(
        getAuthPayloadFromUserAccessToken(teamOnly.value),
      ).rejects.toThrow("Access token not found");
    },
  );

  withTeam(
    "revoking an application takes the team out of it, and revokes it once it has no account left",
    async ({ team, owner, member }) => {
      const shared = await createAuthorizedApp(member, [team, member.account]);
      const teamOnly = await createAuthorizedApp(member, [team]);

      for (const { grant } of [shared, teamOnly]) {
        const res = await sendAs(owner, RevokeAppMutation, {
          input: { teamAccountId: team.id, id: grant.id },
        });
        expectNoGraphQLError(res);
        expect(res.body.data.revokeTeamMemberAuthorizedApp).toBe(grant.id);
      }

      const auth = await getAuthPayloadFromOAuthAccessToken(shared.accessToken);
      expect(auth.scope.map((account) => account.id)).toEqual([
        member.account.id,
      ]);
      await expect(
        getAuthPayloadFromOAuthAccessToken(teamOnly.accessToken),
      ).rejects.toThrow("Access token has been revoked");
    },
  );

  withTeam(
    "only an administrator of the team revokes its access",
    async ({ team, member }) => {
      const token = await createAccessToken(member, [team]);
      const app = await createAuthorizedApp(member, [team]);

      const asMember = await sendAs(member, RevokeTokenMutation, {
        input: { teamAccountId: team.id, id: token.token.id },
      });
      expect(asMember.body.errors[0].extensions.code).toBe("FORBIDDEN");

      const otherTeam = await factory.TeamAccount.create();
      const otherOwner = await createUser();
      await addToTeam(otherTeam, otherOwner, "owner");
      const throughTeam = await sendAs(otherOwner, RevokeAppMutation, {
        input: { teamAccountId: team.id, id: app.grant.id },
      });
      expect(throughTeam.body.errors[0].extensions.code).toBe("FORBIDDEN");
      const throughOwnTeam = await sendAs(otherOwner, RevokeTokenMutation, {
        input: { teamAccountId: otherTeam.id, id: token.token.id },
      });
      expect(throughOwnTeam.body.errors[0].extensions.code).toBe("NOT_FOUND");

      const tokenAuth = await getAuthPayloadFromUserAccessToken(token.value);
      expect(tokenAuth.scope.map((account) => account.id)).toEqual([team.id]);
      const appAuth = await getAuthPayloadFromOAuthAccessToken(app.accessToken);
      expect(appAuth.scope.map((account) => account.id)).toEqual([team.id]);
    },
  );
});
