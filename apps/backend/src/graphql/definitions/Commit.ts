import gqlTag from "graphql-tag";

import { getAccountAvatar, getTextAvatarColor } from "@/account/avatar";
import type { Commit } from "@/database/models";

import type { IResolvers } from "../__generated__/resolver-types";
import type { Context } from "../context";

const { gql } = gqlTag;

export type CommitParent = Pick<
  Commit,
  "projectId" | "sha" | "title" | "authorName" | "authorEmail"
>;

export const typeDefs = gql`
  type Commit {
    sha: String!
    "First line of the commit message, when Argos recorded it"
    title: String
    "Name of the commit author, when Argos recorded it"
    authorName: String
    "The Argos avatar of the project member the author's email belongs to, else an initial"
    authorAvatar: AccountAvatar
  }
`;

/**
 * The account of the project member who holds the commit author's email.
 * Restricted to members, so a crafted commit email reveals no one else.
 */
async function getAuthorAccount(commit: CommitParent, ctx: Context) {
  if (!commit.authorEmail) {
    return null;
  }
  const userId = await ctx.loaders.UserIdByVerifiedEmail.load(
    commit.authorEmail,
  );
  if (!userId) {
    return null;
  }
  const memberIds = await ctx.loaders.ProjectMemberIds.load(commit.projectId);
  if (!memberIds.has(userId)) {
    return null;
  }
  return ctx.loaders.AccountFromRelation.load({ userId });
}

export const resolvers: IResolvers = {
  Commit: {
    authorAvatar: async (commit, _args, ctx) => {
      const { authorName } = commit;
      if (!authorName) {
        return null;
      }
      const account = await getAuthorAccount(commit, ctx);
      if (account) {
        return getAccountAvatar(account, ctx.loaders);
      }
      return {
        url: () => null,
        initial: authorName.charAt(0).toUpperCase(),
        color: getTextAvatarColor(commit.authorEmail ?? authorName),
      };
    },
  },
};
