import { truncate } from "@argos/util/string";
import { GitbeakerRequestError } from "@gitbeaker/rest";
import type { WithGraphModel } from "objection";

import { checkHasActiveAutomationRule } from "@/automation";
import { Commit, GithubRepository, Project } from "@/database/models";
import { checkOctokitErrorStatus, getInstallationOctokit } from "@/github";
import { getGitlabClientForProject } from "@/gitlab";
import { createModelJob } from "@/job-core";

/**
 * Commit titles and author names are written by whoever pushes, so they are
 * kept to what fits a notification field.
 */
const MAX_LENGTH = 100;

type CommitMessage = {
  /** Only the first line is kept, so a whole commit message fits too. */
  title: string;
  authorName?: string | null | undefined;
};

export type CommitDetails = CommitMessage & { sha: string };

function toCommitFields(
  message: CommitMessage,
): Pick<Commit, "title" | "authorName"> {
  const [title = ""] = message.title.split("\n", 1);
  return {
    title: truncate(title.trim(), MAX_LENGTH) || null,
    authorName: truncate(message.authorName?.trim() ?? "", MAX_LENGTH) || null,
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
      };
    }
    const { data } = await octokit.rest.git.getCommit({
      ...params,
      commit_sha: sha,
    });
    return { title: data.message, authorName: data.author.name };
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
    return { title: commit.message, authorName: commit.author_name };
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
});

/**
 * Record the title and author of a new build's commit: the ones the CLI sent,
 * or else the ones the repository's provider tells, fetched in the background
 * when an automation of the project may notify about the build.
 */
export async function recordBuildCommit(input: {
  project: Project;
  /** The commit the build shows, see `getBuildCommitSha`. */
  sha: string;
  details: CommitMessage | null;
}): Promise<void> {
  const { project, sha, details } = input;

  if (details) {
    const fields = {
      ...toCommitFields(details),
      source: "cli" as const,
      jobStatus: "complete" as const,
    };
    // On an ignored conflict Objection hands back the input, without an id.
    const [inserted] = await Commit.query()
      .insert([{ projectId: project.id, sha, ...fields }])
      .onConflict(["projectId", "sha"])
      .ignore()
      .returning("id");
    // The provider could not tell, or is yet to: what the CLI sent wins.
    if (!inserted?.id) {
      await Commit.query()
        .where({ projectId: project.id, sha })
        .where((query) =>
          query.whereNot("jobStatus", "complete").orWhereNull("title"),
        )
        .patch(fields);
    }
    return;
  }

  const source = project.githubRepositoryId
    ? "github"
    : project.gitlabProjectId
      ? "gitlab"
      : null;
  if (!source || !(await checkHasActiveAutomationRule(project.id))) {
    return;
  }
  const [inserted] = await Commit.query()
    .insert([{ projectId: project.id, sha, source, jobStatus: "pending" }])
    .onConflict(["projectId", "sha"])
    .ignore()
    .returning("id");
  if (inserted?.id) {
    await commitJob.push(inserted.id);
  }
}
