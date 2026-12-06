import { invariant } from "@argos/util/invariant";
import { GitbeakerRequestError } from "@gitbeaker/rest";

import { Project } from "@/database/models";
import { getGitlabClientForProject, type GitlabProjectClient } from "@/gitlab";
import { UnretryableError } from "@/job-core";

import { MergeBaseStrategy } from "../types";

export const GitlabStrategy: MergeBaseStrategy<GitlabProjectClient> = {
  detect: (project: Project) => Boolean(project.gitlabProjectId),
  getContext: async (project: Project) => {
    const { account, gitlabProject } = await project.$fetchGraph(
      "[account, gitlabProject]",
      { skipFetched: true },
    );

    invariant(gitlabProject, "no gitlab project found", UnretryableError);

    return getGitlabClientForProject(account, gitlabProject, {
      mode: "headless",
    });
  },
  getMergeBaseCommitSha: async (args) => {
    try {
      const result = await args.ctx.client.Repositories.mergeBase(
        args.ctx.gitlabProjectId,
        [args.base, args.head],
      );
      return result.id;
    } catch (error) {
      // A revision GitLab does not know: no base, as with the other providers.
      if (
        error instanceof GitbeakerRequestError &&
        error.cause?.response.status === 404
      ) {
        return null;
      }
      throw error;
    }
  },
  async *listCommitPages(args) {
    const perPage = 100;
    for (let page = 1; ; page++) {
      // An explicit `page` makes gitbeaker fetch that page alone, instead of
      // following every `next` link through the whole history.
      const commits = await args.ctx.client.Commits.all(
        args.ctx.gitlabProjectId,
        { refName: args.sha, perPage, page },
      );
      yield commits.map((commit) => commit.id);
      if (commits.length < perPage) {
        return;
      }
    }
  },
};
