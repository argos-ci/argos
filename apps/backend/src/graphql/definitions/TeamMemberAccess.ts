import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import type { Account } from "@/database/models";
import { loadAccountById } from "@/database/services/team-member";
import {
  listTeamMemberAccessTokens,
  listTeamMemberAuthorizedApps,
  revokeTeamMemberAccessToken,
  revokeTeamMemberAuthorizedApp,
} from "@/database/services/team-member-access";

import type { IResolvers } from "../__generated__/resolver-types";
import type { Context } from "../context";
import { toGraphQLError, unauthenticated } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  "A personal access token of a member that has the team in its scope."
  type TeamMemberAccessToken {
    id: ID!
    name: String!
    createdAt: DateTime!
    expireAt: DateTime
    "When the token was last used, on any of its accounts"
    lastUsedAt: DateTime
    "The member who owns the token"
    user: User!
  }

  "An application a member authorized to act on the team."
  type TeamMemberAuthorizedApp {
    id: ID!
    client: OAuthClient!
    scopes: [String!]!
    createdAt: DateTime!
    "When the application last used its access, on any of its accounts"
    lastUsedAt: DateTime
    "The member who authorized the application"
    user: User!
  }

  extend type Team {
    "Personal access tokens of members that reach the team, null when the viewer is not an administrator"
    memberAccessTokens: [TeamMemberAccessToken!]
    "Applications members authorized on the team, null when the viewer is not an administrator"
    memberAuthorizedApps: [TeamMemberAuthorizedApp!]
  }

  input RevokeTeamMemberAccessTokenInput {
    teamAccountId: ID!
    id: ID!
  }

  input RevokeTeamMemberAuthorizedAppInput {
    teamAccountId: ID!
    id: ID!
  }

  extend type Mutation {
    "Remove a team from the scope of a member's personal access token, returning the token id"
    revokeTeamMemberAccessToken(input: RevokeTeamMemberAccessTokenInput!): ID!
    "Remove a team from an application a member authorized, returning its id"
    revokeTeamMemberAuthorizedApp(
      input: RevokeTeamMemberAuthorizedAppInput!
    ): ID!
  }
`;

/**
 * The team behind an account the viewer administers, or `null`: its members'
 * credentials are hidden from everyone else.
 */
async function getAdministeredTeam(account: Account, ctx: Context) {
  if (!ctx.auth) {
    throw unauthenticated();
  }
  invariant(account.teamId, "A Team account has a team");
  const permissions = await ctx.loaders.AccountPermissions.load({
    account,
    auth: ctx.auth,
  });
  return permissions.includes("admin")
    ? { accountId: account.id, teamId: account.teamId }
    : null;
}

async function loadMember(userId: string, ctx: Context) {
  const account = await ctx.loaders.AccountFromRelation.load({ userId });
  invariant(account, "A team member credential has no user account");
  return account;
}

export const resolvers: IResolvers = {
  TeamMemberAccessToken: {
    user: (token, _args, ctx) => loadMember(token.userId, ctx),
  },
  TeamMemberAuthorizedApp: {
    client: async (grant, _args, ctx) => {
      const client = await ctx.loaders.OAuthClient.load(grant.oauthClientId);
      invariant(client, "An OAuth grant has no client");
      return client;
    },
    user: (grant, _args, ctx) => loadMember(grant.userId, ctx),
  },
  Team: {
    memberAccessTokens: async (account, _args, ctx) => {
      const team = await getAdministeredTeam(account, ctx);
      return team ? listTeamMemberAccessTokens(team) : null;
    },
    memberAuthorizedApps: async (account, _args, ctx) => {
      const team = await getAdministeredTeam(account, ctx);
      return team ? listTeamMemberAuthorizedApps(team) : null;
    },
  },
  Mutation: {
    revokeTeamMemberAccessToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const { teamAccountId, id } = args.input;
      try {
        const account = await loadAccountById(teamAccountId);
        await revokeTeamMemberAccessToken({
          account,
          auth: ctx.auth,
          tokenId: id,
        });
        return id;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    revokeTeamMemberAuthorizedApp: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw unauthenticated();
      }
      const { teamAccountId, id } = args.input;
      try {
        const account = await loadAccountById(teamAccountId);
        await revokeTeamMemberAuthorizedApp({
          account,
          auth: ctx.auth,
          grantId: id,
        });
        return id;
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
  },
};
