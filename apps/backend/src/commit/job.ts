import { truncate } from "@argos/util/string";
import { GitbeakerRequestError } from "@gitbeaker/rest";
import type { WithGraphModel } from "objection";

import { Commit, GithubRepository, Project } from "@/database/models";
import { checkOctokitErrorStatus, getInstallationOctokit } from "@/github";
import { getGitlabClientForProject } from "@/gitlab";
import { createModelJob } from "@/job-core";

/**
 * Commit titles and author names are written by whoever pushes, so they are
 * kept to what fits a notification field.
 */
const MAX_LENGTH = 100;

export type CommitMessage = {
  /** Only the first line is kept, so a whole commit message fits too. */
  title: string;
  authorName?: string | null | undefined;
  authorEmail?: string | null | undefined;
};

/** An email cut short would match nobody, so a longer one is dropped. */
function toAuthorEmail(email: string | null | undefined): string | null {
  const trimmed = email?.trim();
  return trimmed && trimmed.length <= 255 ? trimmed : null;
}

export function toCommitFields(
  message: CommitMessage,
): Pick<Commit, "title" | "authorName" | "authorEmail"> {
  const [title = ""] = message.title.split("\n", 1);
  return {
    title: truncate(title.trim(), MAX_LENGTH) || null,
    authorName: truncate(message.authorName?.trim() ?? "", MAX_LENGTH) || null,
    authorEmail: toAuthorEmail(message.authorEmail),
  };
}

async function fetchGitHubCommit(
  repository: WithGraphModel<
    GithubRepository,
    "[githubAccount, repoInstallations.installation]"
  >,
  sha: string,
): Promise<CommitMessage | null> {
  const installation = GithubRepository.pickBestInstallation(repository);
  if (!installation) {
    return null;
  }
  const octokit = await getInstallationOctokit(installation);
  if (!octokit) {
    return null;
  }
  const params = {
    owner: repository.githubAccount.login,
    repo: repository.name,
  };
  try {
    // The light app cannot read the repository content, but each check suite
    // carries the commit it runs on, and the CI running the build has one.
    if (installation.app === "light") {
      const { data } = await octokit.rest.checks.listSuitesForRef({
        ...params,
        ref: sha,
        per_page: 1,
      });
      const [suite] = data.check_suites;
      if (!suite) {
        return null;
      }
      return {
        title: suite.head_commit.message,
        authorName: suite.head_commit.author?.name,
        authorEmail: suite.head_commit.author?.email,
      };
    }
    const { data } = await octokit.rest.git.getCommit({
      ...params,
      commit_sha: sha,
    });
    return {
      title: data.message,
      authorName: data.author.name,
      authorEmail: data.author.email,
    };
  } catch (error) {
    if (
      checkOctokitErrorStatus(404, error) ||
      checkOctokitErrorStatus(403, error)
    ) {
      return null;
    }
    throw error;
  }
}

async function fetchGitLabCommit(
  project: WithGraphModel<Project, "gitlabProject">,
  sha: string,
): Promise<CommitMessage | null> {
  if (!project.gitlabProject) {
    return null;
  }
  const { account } = await project.$fetchGraph("account");
  const gitlab = await getGitlabClientForProject(
    account,
    project.gitlabProject,
    { mode: "headless" },
  );
  if (!gitlab) {
    return null;
  }
  try {
    const commit = await gitlab.client.Commits.show(
      gitlab.gitlabProjectId,
      sha,
    );
    return {
      title: commit.message,
      authorName: commit.author_name,
      authorEmail: commit.author_email,
    };
  } catch (error) {
    if (
      error instanceof GitbeakerRequestError &&
      error.cause?.response.status === 404
    ) {
      return null;
    }
    throw error;
  }
}

async function fetchCommit(commit: Commit): Promise<void> {
  const project = await Project.query()
    .findById(commit.projectId)
    .withGraphFetched(
      "[gitlabProject, githubRepository.[githubAccount, repoInstallations.installation]]",
    )
    .throwIfNotFound();
  const message = project.githubRepository
    ? await fetchGitHubCommit(project.githubRepository, commit.sha)
    : await fetchGitLabCommit(project, commit.sha);
  if (message) {
    await commit.$query().patch(toCommitFields(message));
  }
}

/**
 * Fetch the title and author of a commit from its repository's provider.
 */
export const commitJob = createModelJob("commit", Commit, fetchCommit, {
  ignoreMissing: true,
  awaitable: true,
});
