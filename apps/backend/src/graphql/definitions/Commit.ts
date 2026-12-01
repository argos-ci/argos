import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import { getAccountAvatar, getTextAvatarColor } from "@/account/avatar";
import type { Commit } from "@/database/models";
import { parseGithubNoreplyEmail } from "@/github/noreply-email";

import type { IResolvers } from "../__generated__/resolver-types";
import type { Context } from "../context";

const { gql } = gqlTag;

export const typeDefs = gql`
  type Commit {
    sha: String!
    "First line of the commit message"
    title: String
    authorName: String
    "The Argos avatar of the project member the author's email belongs to, else an initial"
    authorAvatar: AccountAvatar
  }
`;

async function getProjectMemberIds(projectId: string, ctx: Context) {
  const project = await ctx.loaders.Project.load(projectId);
  invariant(project, "Project not found");
  return ctx.loaders.ProjectMemberIds.load(project);
}

/**
 * The account of the project member the commit author's email belongs to.
 * Restricted to members, so a crafted commit email reveals no one else.
 */
async function getAuthorAccount(commit: Commit, ctx: Context) {
  const { authorEmail } = commit;
  if (!authorEmail) {
    return null;
  }
  // A private GitHub email is no address a user verifies on Argos, but it
  // names the GitHub user their Argos account may be linked to.
  const githubUser = parseGithubNoreplyEmail(authorEmail);
  const [userId, memberIds] = await Promise.all([
    githubUser
      ? ctx.loaders.UserIdByGithubUser.load(githubUser)
      : ctx.loaders.UserIdByVerifiedEmail.load(authorEmail),
    getProjectMemberIds(commit.projectId, ctx),
  ]);
  if (!userId || !memberIds.has(userId)) {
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
