import { truncate } from "@argos/util/string";
import { GitbeakerRequestError } from "@gitbeaker/rest";
import type { WithGraphModel } from "objection";

import { checkHasActiveAutomationRule } from "@/automation";
import { getBuildCommitSha } from "@/build/commit";
import {
  Build,
  Commit,
  GithubRepository,
  type CommitSource,
  type Project,
} from "@/database/models";
import { checkOctokitErrorStatus, getInstallationOctokit } from "@/github";
import { getGitlabClientForProject } from "@/gitlab";
import { createJob } from "@/job-core";

/**
 * Commit titles and author names are written by whoever pushes, so they are
 * kept to what fits a notification field.
 */
const MAX_LENGTH = 100;

type CommitInput = {
  projectId: string;
  sha: string;
  /** Only the first line is kept, so a whole commit message fits too. */
  title: string;
  authorName?: string | null | undefined;
  source: CommitSource;
};

export type CommitDetails = Pick<CommitInput, "sha" | "title" | "authorName">;

type ProviderCommit = Pick<CommitInput, "title" | "authorName" | "source">;

/**
 * Record the title and author of a commit, unless the project has them already.
 */
async function saveCommit(input: CommitInput): Promise<void> {
  const [title = ""] = input.title.split("\n", 1);
  await Commit.query()
    .insert({
      projectId: input.projectId,
      sha: input.sha,
      title: truncate(title.trim(), MAX_LENGTH) || null,
      authorName: truncate(input.authorName?.trim() ?? "", MAX_LENGTH) || null,
      source: input.source,
    })
    .onConflict(["projectId", "sha"])
    .ignore();
}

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
        title: suite.head_commit.message,
        authorName: suite.head_commit.author?.name,
        source: "github",
      };
    }
    const { data } = await octokit.rest.git.getCommit({
      ...params,
      commit_sha: sha,
    });
    return {
      title: data.message,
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
  project: WithGraphModel<Project, "gitlabProject">,
  sha: string,
): Promise<ProviderCommit | null> {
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
    .withGraphFetched("compareScreenshotBucket")
    .throwIfNotFound();
  const sha = getBuildCommitSha(build, build.compareScreenshotBucket);

  const existing = await Commit.query()
    .select("id")
    .findOne({ projectId: build.projectId, sha });
  if (existing) {
    return;
  }

  const { project } = await build.$fetchGraph(
    "project.[gitlabProject, githubRepository.[githubAccount, repoInstallations.installation]]",
  );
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
 * provider.
 */
export const buildCommitJob = createJob<string>("buildCommit", {
  perform: fetchBuildCommit,
});

/**
 * Record the title and author of a new build's commit: the ones the CLI sent,
 * or else the ones the repository's provider tells, fetched in the background
 * when an automation of the project may notify about the build.
 */
export async function recordBuildCommit(input: {
  project: Project;
  build: Build;
  details: CommitDetails | null;
}): Promise<void> {
  const { project, build, details } = input;
  if (details) {
    await saveCommit({ projectId: project.id, source: "cli", ...details });
    return;
  }
  if (!project.githubRepositoryId && !project.gitlabProjectId) {
    return;
  }
  if (await checkHasActiveAutomationRule(project.id)) {
    await buildCommitJob.push(build.id);
  }
}
