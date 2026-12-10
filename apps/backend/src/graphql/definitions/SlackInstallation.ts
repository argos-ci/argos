import gqlTag from "graphql-tag";

import { checkSlackInstallationIsUpToDate } from "@/slack/app";

import type { IResolvers } from "../__generated__/resolver-types";

const { gql } = gqlTag;

export const typeDefs = gql`
  type SlackInstallation implements Node {
    id: ID!
    connectedAt: DateTime!
    teamName: String!
    teamDomain: String!
    isUpToDate: Boolean!
  }
`;

export const resolvers: IResolvers = {
  SlackInstallation: {
    isUpToDate: (installation) =>
      checkSlackInstallationIsUpToDate(installation),
  },
};
