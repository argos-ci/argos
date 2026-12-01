import gqlTag from "graphql-tag";

const { gql } = gqlTag;

export const typeDefs = gql`
  type Commit {
    sha: String!
    "First line of the commit message, when Argos recorded it"
    title: String
    "Name of the commit author, when Argos recorded it"
    authorName: String
  }
`;
