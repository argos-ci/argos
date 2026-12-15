import gqlTag from "graphql-tag";

import { getApiKeyExposure } from "@/api-key-exposure";
import { getAuthMethodForTeam } from "@/auth/payload";
import { UserAccessToken, UserAccessTokenScope } from "@/database/models";
import { hashToken } from "@/database/services/crypto";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";

import type { IResolvers } from "../__generated__/resolver-types";
import { getAccessibleAccounts } from "../services/account";
import { badUserInput, forbidden, invalidId } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum UserAccessTokenSource {
    user
    cli
  }

  type UserAccessToken {
    id: ID!
    name: String!
    createdAt: DateTime!
    expireAt: DateTime
    lastUsedAt: DateTime
    source: UserAccessTokenSource!
    scope: [Account!]!
    "Where the API key was found in public, null when it was not"
    exposure: ApiKeyExposure
  }

  type CreateUserAccessTokenPayload {
    accessToken: UserAccessToken!
    "The API key value, only returned once at creation"
    token: String!
  }

  input CreateUserAccessTokenInput {
    name: String!
    accountIds: [ID!]!
    expireInDays: Int
  }

  input DeleteUserAccessTokenInput {
    id: ID!
  }

  input UpdateUserAccessTokenInput {
    id: ID!
    name: String!
  }

  extend type Mutation {
    "Create a personal API key"
    createUserAccessToken(
      input: CreateUserAccessTokenInput!
    ): CreateUserAccessTokenPayload!
    "Update a personal API key"
    updateUserAccessToken(input: UpdateUserAccessTokenInput!): UserAccessToken!
    "Delete a personal API key"
    deleteUserAccessToken(input: DeleteUserAccessTokenInput!): User!
  }
`;

export const resolvers: IResolvers = {
  UserAccessToken: {
    exposure: (userAccessToken) => getApiKeyExposure(userAccessToken),
    scope: async (userAccessToken) => {
      const scopes = await UserAccessTokenScope.query()
        .where("userAccessTokenId", userAccessToken.id)
        .withGraphFetched("account");
      return scopes.map((scope) => {
        return scope.account;
      });
    },
  },
  Mutation: {
    createUserAccessToken: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw forbidden();
      }
      const userId = auth.user.id;

      const { name, accountIds, expireInDays } = args.input;

      if (!name.trim()) {
        throw badUserInput("API key name cannot be empty");
      }

      const accessibleAccounts = await getAccessibleAccounts({
        accountIds,
        userId,
      });

      if (accessibleAccounts.length !== accountIds.length) {
        throw badUserInput("One or more accounts are not accessible");
      }

      const token = UserAccessToken.generateToken();
      const expireAt =
        expireInDays != null
          ? new Date(
              Date.now() + expireInDays * 24 * 60 * 60 * 1000,
            ).toISOString()
          : null;

      const accessToken = await transaction(async (trx) => {
        const userAccessToken = await UserAccessToken.query(trx).insertAndFetch(
          {
            userId,
            name: name.trim(),
            token: hashToken(token),
            lastUsedAt: null,
            expireAt,
            source: "user",
          },
        );

        await UserAccessTokenScope.query(trx).insert(
          accessibleAccounts.map((account) => ({
            userAccessTokenId: userAccessToken.id,
            accountId: account.id,
            authMethod: getAuthMethodForTeam(auth, account.teamId),
          })),
        );

        return userAccessToken;
      });

      return { accessToken, token };
    },
    updateUserAccessToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw forbidden();
      }

      const { id, name } = args.input;
      const trimmedName = name.trim();

      if (!trimmedName) {
        throw badUserInput("API key name cannot be empty");
      }

      const token = await UserAccessToken.query().findOne({
        id,
        userId: ctx.auth.user.id,
      });

      if (!token) {
        throw badUserInput("API key not found.");
      }

      return token.$query().patchAndFetch({
        name: trimmedName,
      });
    },
    deleteUserAccessToken: async (_root, args, ctx) => {
      if (!ctx.auth) {
        throw forbidden();
      }

      const { id } = args.input;

      if (!isValidPgBigInt(id)) {
        throw invalidId();
      }

      await UserAccessToken.query().delete().where({
        id,
        userId: ctx.auth.user.id,
      });

      return ctx.auth.account;
    },
  },
};
