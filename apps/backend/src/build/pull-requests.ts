import type { Build, Project } from "@/database/models";

import { getPullRequestUrl, loadRepositoryGraph } from "./repository-url";

/**
 * The pull requests a build is for: one at most, or every pull request of its
 * group in a merge queue.
 */
export async function getBuildPullRequests(build: Build, project: Project) {
  const [{ pullRequest, originPullRequest, mergeQueueGhPullRequests }] =
    await Promise.all([
      build
        .$clone()
        .$fetchGraph(
          "[pullRequest, originPullRequest, mergeQueueGhPullRequests.githubPullRequest]",
        ),
      loadRepositoryGraph(project),
    ]);
  const queued = mergeQueueGhPullRequests.map(
    ({ githubPullRequest }) => githubPullRequest,
  );
  const single =
    pullRequest ??
    originPullRequest ??
    // GitLab, or a project without a repository: only the number is known.
    (build.prNumber ? { number: build.prNumber, title: null } : null);
  const pullRequests = queued.length > 0 ? queued : single ? [single] : [];
  return pullRequests
    .map(({ number, title }) => ({
      number,
      title,
      url: getPullRequestUrl(project, { number }),
    }))
    .sort((a, b) => a.number - b.number);
}
