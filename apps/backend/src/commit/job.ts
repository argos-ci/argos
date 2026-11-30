import { GitbeakerRequestError } from "@gitbeaker/rest";
import type { WithGraphModel } from "objection";

import { getBuildCommitSha } from "@/build/commit";
import {
  Build,
  Commit,
  GithubRepository,
  type Project,
} from "@/database/models";
import { checkOctokitErrorStatus, getInstallationOctokit } from "@/github";
import { getGitlabClientForProject } from "@/gitlab";
import { createJob } from "@/job-core";

import { saveCommit, type CommitInput } from "./save";

type ProviderCommit = Pick<CommitInput, "message" | "authorName" | "source">;

async function fetchGitHubCommit(
  repository: WithGraphModel<
    GithubRepository,
    "[githubAccount, repoInstallations.installation]"
  >,
  sha: string,
): Promise<ProviderCommit | null> {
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
        message: suite.head_commit.message,
        authorName: suite.head_commit.author?.name ?? null,
        source: "github",
      };
    }
    const { data } = await octokit.rest.git.getCommit({
      ...params,
      commit_sha: sha,
    });
    return {
      message: data.message,
      authorName: data.author.name,
      source: "github",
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
  project: WithGraphModel<Project, "[account, gitlabProject]">,
  sha: string,
): Promise<ProviderCommit | null> {
  if (!project.gitlabProject) {
    return null;
  }
  const gitlab = await getGitlabClientForProject(
    project.account,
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
      message: commit.message,
      authorName: commit.author_name,
      source: "gitlab",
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

async function fetchBuildCommit(buildId: string): Promise<void> {
  const build = await Build.query()
    .findById(buildId)
    .withGraphFetched(
      "[compareScreenshotBucket, project.[account, gitlabProject, githubRepository.[githubAccount, repoInstallations.installation]]]",
    )
    .throwIfNotFound();
  const sha = getBuildCommitSha(build, build.compareScreenshotBucket);

  const existing = await Commit.query()
    .select("id")
    .findOne({ projectId: build.projectId, sha });
  if (existing) {
    return;
  }

  const { project } = build;
  const commit = project.githubRepository
    ? await fetchGitHubCommit(project.githubRepository, sha)
    : await fetchGitLabCommit(project, sha);
  if (!commit) {
    return;
  }
  await saveCommit({ projectId: build.projectId, sha, ...commit });
}

/**
 * Fetch the title and author of a new build's commit from its repository's
 * provider, so the build's notifications read them instead of waiting on it.
 */
export const buildCommitJob = createJob<string>("buildCommit", {
  perform: fetchBuildCommit,
});
