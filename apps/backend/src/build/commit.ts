import { setTimeout as delay } from "node:timers/promises";
import { truncate } from "@argos/util/string";
import type { WithGraphModel } from "objection";

import {
  GithubRepository,
  type Build,
  type ScreenshotBucket,
} from "@/database/models";
import { checkOctokitErrorStatus, getInstallationOctokit } from "@/github";
import { getGitlabClientForProject } from "@/gitlab";
import logger from "@/logger";
import { redisCache } from "@/util/redis";

export type BuildCommit = {
  sha: string;
  /** First line of the commit message. */
  title: string | null;
  authorName: string | null;
};

type CommitDetails = Pick<BuildCommit, "title" | "authorName">;

type ProviderCommit = { message: string; authorName: string };

/**
 * A notification goes out without the details rather than wait on a provider
 * that does not answer: the job running it times out after 20s.
 */
const LOOKUP_TIMEOUT = 5_000;

/**
 * Commit titles and author names are written by whoever pushes, so they are
 * kept to what fits a notification field.
 */
const MAX_LENGTH = 100;

/**
 * Every notification of a build, and of each review after it, asks about the
 * same commit. A thrown error is not cached, a commit the provider won't show
 * is.
 */
const commitDetailsStore = redisCache.createStore({
  getCacheKey: (build: Build, sha: string) => [
    "commit-details",
    build.projectId,
    sha,
  ],
  fetch: fetchCommitDetails,
  timeout: LOOKUP_TIMEOUT,
});

/**
 * The commit a build was run for, with its title and author when the
 * repository's provider can tell them.
 *
 * On a pull request, CI checks out a test-merge commit that nobody wrote and no
 * branch contains: `prHeadCommit` is the commit that was pushed.
 */
export async function getBuildCommit(args: {
  build: Build;
  compareScreenshotBucket: ScreenshotBucket;
}): Promise<BuildCommit> {
  const { build, compareScreenshotBucket } = args;
  const sha = build.prHeadCommit ?? compareScreenshotBucket.commit;
  // The store's timeout bounds a fetch, not the wait for the job holding it.
  const details = await Promise.race([
    commitDetailsStore.get(build, sha).catch((error: unknown) => {
      logger.warn(
        { error, buildId: build.id, sha },
        "Failed to fetch commit details",
      );
      return null;
    }),
    delay(LOOKUP_TIMEOUT, null, { ref: false }),
  ]);
  if (!details) {
    return { sha, title: null, authorName: null };
  }
  return { sha, ...details };
}

async function fetchCommitDetails(
  build: Build,
  sha: string,
): Promise<CommitDetails | null> {
  const commit = await fetchProviderCommit(build, sha);
  if (!commit) {
    return null;
  }
  const [title = ""] = commit.message.split("\n", 1);
  return {
    title: truncate(title.trim(), MAX_LENGTH) || null,
    authorName: truncate(commit.authorName.trim(), MAX_LENGTH) || null,
  };
}

async function fetchProviderCommit(
  build: Build,
  sha: string,
): Promise<ProviderCommit | null> {
  const { project } = await build
    .$clone()
    .$fetchGraph(
      "project.[account, gitlabProject, githubRepository.[githubAccount, repoInstallations.installation]]",
    );

  if (project.githubRepository) {
    return fetchGitHubCommit(project.githubRepository, sha);
  }

  if (project.gitlabProject) {
    const gitlab = await getGitlabClientForProject(
      project.account,
      project.gitlabProject,
      { mode: "headless" },
    );
    if (!gitlab) {
      return null;
    }
    const commit = await gitlab.client.Commits.show(
      gitlab.gitlabProjectId,
      sha,
    );
    return { message: commit.message, authorName: commit.author_name };
  }

  return null;
}

async function fetchGitHubCommit(
  repository: WithGraphModel<
    GithubRepository,
    "[githubAccount, repoInstallations.installation]"
  >,
  sha: string,
): Promise<ProviderCommit | null> {
  const installation = GithubRepository.pickBestInstallation(repository);
  // The light app has no access to the repository content.
  if (!installation || installation.app === "light") {
    return null;
  }
  const octokit = await getInstallationOctokit(installation);
  if (!octokit) {
    return null;
  }
  try {
    const { data } = await octokit.rest.git.getCommit({
      owner: repository.githubAccount.login,
      repo: repository.name,
      commit_sha: sha,
    });
    return { message: data.message, authorName: data.author.name };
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
