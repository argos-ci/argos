import {
  GithubAccount,
  Project,
  Test,
  type GithubRepository,
  type OriginRepository,
} from "@/database/models";
import { getUserFromGithubAccount } from "@/database/services/build-notification-subscription";
import { isValidPgBigInt } from "@/database/util/biginteger";
import logger from "@/logger";
import type { OriginApiPullRequest } from "@/origin/api";
import { getOriginPullRequestUrl } from "@/origin/url";
import { safeParseTestId } from "@/util/test-id";
import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import { parseResolvedTestIds } from "./keywords";
import { resolveTest, type TestResolutionPullRequest } from "./resolve";

/**
 * Resolve the tests a merged pull request's description marks as fixed
 * ("Fixes WEB-XF23D"), in its merge commit. Only tests of the projects linked
 * to the pull request's repository resolve: a description can't reach a
 * project the repository has nothing to do with.
 */
async function resolveTestsFromPullRequest(input: {
  projects: Project[];
  body: string | null;
  mergeCommitSha: string | null;
  pullRequest: TestResolutionPullRequest;
  authorUserId: string | null;
}): Promise<void> {
  const { projects, body, mergeCommitSha, pullRequest, authorUserId } = input;
  const projectsByName = new Map(
    projects.map((project) => [project.name.toUpperCase(), project]),
  );
  const commit =
    mergeCommitSha && GIT_COMMIT_SHA_REGEX.test(mergeCommitSha)
      ? mergeCommitSha
      : null;

  for (const id of parseResolvedTestIds(body ?? "")) {
    const parsed = safeParseTestId(id);
    if (!parsed || !isValidPgBigInt(parsed.testId)) {
      continue;
    }
    const project = projectsByName.get(parsed.projectName);
    if (!project) {
      continue;
    }
    const test = await Test.query().findOne({
      id: parsed.testId,
      projectId: project.id,
    });
    if (!test) {
      continue;
    }
    await resolveTest({ test, userId: authorUserId, commit, pullRequest });
    logger.info(
      { testId: test.id, pullRequestUrl: pullRequest.url },
      "Test resolved by a pull request",
    );
  }
}

/**
 * Resolve the tests a merged GitHub pull request marks as fixed. Reads the
 * webhook payload: a pull request with no build has no row in Argos.
 */
export async function resolveTestsFromGithubPullRequest(input: {
  repository: GithubRepository;
  pullRequest: {
    number: number;
    html_url: string;
    body: string | null;
    merge_commit_sha: string | null;
    user: { id: number } | null;
  };
}): Promise<void> {
  const { repository, pullRequest } = input;
  if (
    !pullRequest.body ||
    parseResolvedTestIds(pullRequest.body).length === 0
  ) {
    return;
  }
  const [projects, authorUserId] = await Promise.all([
    Project.queryNotDeleted().where("githubRepositoryId", repository.id),
    (async () => {
      if (!pullRequest.user) {
        return null;
      }
      const githubAccount = await GithubAccount.query()
        .select("id")
        .findOne({ githubId: pullRequest.user.id });
      if (!githubAccount) {
        return null;
      }
      const user = await getUserFromGithubAccount(githubAccount.id);
      return user?.id ?? null;
    })(),
  ]);
  await resolveTestsFromPullRequest({
    projects,
    body: pullRequest.body,
    mergeCommitSha: pullRequest.merge_commit_sha,
    pullRequest: { number: pullRequest.number, url: pullRequest.html_url },
    authorUserId,
  });
}

/**
 * Resolve the tests a merged Origin pull request marks as fixed. Origin users
 * are not linked to Argos accounts, so the resolution has no author.
 */
export async function resolveTestsFromOriginPullRequest(input: {
  repository: OriginRepository;
  pullRequest: Pick<OriginApiPullRequest, "number" | "body" | "mergeCommitSha">;
}): Promise<void> {
  const { repository, pullRequest } = input;
  if (parseResolvedTestIds(pullRequest.body).length === 0) {
    return;
  }
  const projects = await Project.queryNotDeleted().where(
    "originRepositoryId",
    repository.id,
  );
  await resolveTestsFromPullRequest({
    projects,
    body: pullRequest.body,
    mergeCommitSha: pullRequest.mergeCommitSha ?? null,
    pullRequest: {
      number: pullRequest.number,
      url: getOriginPullRequestUrl({
        ownerSlug: repository.ownerSlug,
        name: repository.name,
        number: pullRequest.number,
      }),
    },
    authorUserId: null,
  });
}
