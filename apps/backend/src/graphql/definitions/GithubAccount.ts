import gqlTag from "graphql-tag";

import { getAvatarColor, getGitHubAvatarFactory } from "@/account/avatar";

import type { IResolvers } from "../__generated__/resolver-types";

const { gql } = gqlTag;

export const typeDefs = gql`
  type GithubAccount implements Node {
    id: ID!
    login: String!
    name: String
    url: String!
    avatar: AccountAvatar!
    lastLoggedAt: DateTime
  }
`;

export const resolvers: IResolvers = {
  GithubAccount: {
    url: (ghAccount) => {
      return `https://github.com/${ghAccount.login}`;
    },
    avatar: (ghAccount) => {
      const initial = (
        (ghAccount.name || ghAccount.login)[0] || "x"
      ).toUpperCase();
      const color = getAvatarColor(ghAccount.id);

      return {
        // GitHub serves no picture at a bot's login (`dependabot[bot].png` is a
        // 404), so its initial stands in for it.
        url:
          ghAccount.type === "bot"
            ? () => null
            : getGitHubAvatarFactory({ login: ghAccount.login }),
        initial,
        color,
      };
    },
  },
};
