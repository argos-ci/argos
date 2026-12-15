import gqlTag from "graphql-tag";

const { gql } = gqlTag;

export const typeDefs = gql`
  "A public location an API key was found at, reported by TruffleHog"
  type ApiKeyExposure {
    "Where the API key was found"
    url: String!
    "When Argos learned the API key was public"
    exposedAt: DateTime!
    "When Argos revokes the API key"
    revokeAt: DateTime!
  }
`;
