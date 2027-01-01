import { invariant } from "@argos/util/invariant";

import { assertAccountHasCapacity } from "@/account/capacity";
import type { AuthProjectSource } from "@/auth/payload";
import { pushBuildNotification } from "@/build-notification";
import { getBuildCommitSha } from "@/build/commit";
import { recordBuildCommit, type CommitDetails } from "@/commit/record";
import { transaction } from "@/database";
import {
  Build,
  BuildMergeQueueGhPullRequest,
  BuildMode,
  Project,
  ScreenshotBucket,
} from "@/database/models";
import { subscribeBuildPullRequestCreator } from "@/database/services/build-notification-subscription";
import { getOrCreatePullRequest } from "@/github-pull-request/create";
import {
  getOrCreateOriginPullRequest,
  resolveOriginPullRequestNumber,
} from "@/origin-pull-request";
import { boom } from "@/util/error";
import { redisLock } from "@/util/redis";

export async function createBuild(params: {
  project: Project;
  authSource: AuthProjectSource;
  commit: string;
  branch: string;
  buildName: string | null;
  parallel: { nonce: string } | null;
  prNumber: number | null;
  prHeadCommit: string | null;
  baseCommit: string | null;
  parentCommits: string[] | null;
  baseBranch: string | null;
  mode: BuildMode | null;
  ciProvider: string | null;
  mergeQueue: boolean;
  mergeQueuePrNumbers?: number[] | null;
  argosSdk: string | null;
  runId: string | null;
  runAttempt: number | null;
  skipped: boolean | null;
  subset: boolean;
  commitDetails: CommitDetails | null;
}) {
  const { account } = await params.project.$fetchGraph("account", {
    skipFetched: true,
  });
  await assertAccountHasCapacity(account, "Build");

  const buildName = params.buildName || "default";
  const mode = params.mode ?? "ci";
  const mergeQueuePrNumbers = params.mergeQueuePrNumbers
    ? [...new Set(params.mergeQueuePrNumbers)]
    : [];

  if (mergeQueuePrNumbers.length > 0 && !params.mergeQueue) {
    throw boom(
      400,
      "`mergeQueue` must be `true` when `mergeQueuePrNumbers` is provided",
    );
  }

  const { githubRepositoryId } = params.project;
  if (mergeQueuePrNumbers.length > 0 && !githubRepositoryId) {
    throw boom(
      400,
      "`mergeQueuePrNumbers` requires a project linked to a GitHub repository. Link one in the project settings.",
    );
  }

  const commitSha = getBuildCommitSha(
    { prHeadCommit: params.prHeadCommit },
    { commit: params.commit },
  );
  if (params.commitDetails && params.commitDetails.sha !== commitSha) {
    throw boom(
      400,
      "`commitDetails.sha` must be `prHeadCommit` when it is set, `commit` otherwise",
    );
  }

  const [pullRequest, originPullRequest, mergeQueuePullRequests] =
    await Promise.all([
      (async () => {
        if (!params.prNumber) {
          return null;
        }
        if (!githubRepositoryId) {
          return null;
        }
        return getOrCreatePullRequest({
          githubRepositoryId,
          number: params.prNumber,
        });
      })(),
      (async () => {
        if (!params.project.originRepositoryId) {
          return null;
        }
        await params.project.$fetchGraph("originRepository", {
          skipFetched: true,
        });
        invariant(
          params.project.originRepository,
          "originRepository not found",
        );
        // Origin has no CI of its own, so the build may only name its branch:
        // Origin then says which pull request it belongs to. Not for the
        // default branch, nothing opens a pull request from it.
        const { originRepository } = params.project;
        const prNumber =
          params.prNumber ??
          (params.branch === originRepository.defaultBranch
            ? null
            : await resolveOriginPullRequestNumber({
                repository: originRepository,
                branch: params.branch,
              }));
        if (!prNumber) {
          return null;
        }
        return getOrCreateOriginPullRequest({
          originRepositoryId: params.project.originRepositoryId,
          number: prNumber,
        });
      })(),
      (async () => {
        if (!githubRepositoryId) {
          return [];
        }
        return Promise.all(
          mergeQueuePrNumbers.map((number) =>
            getOrCreatePullRequest({
              githubRepositoryId,
              number,
            }),
          ),
        );
      })(),
    ]);

  const build = await redisLock.acquire(
    ["create-build", params.project.id],
    async () => {
      return transaction(async (trx) => {
        const bucket = await ScreenshotBucket.query(trx).insertAndFetch({
          name: buildName,
          commit: params.commit,
          branch: params.branch,
          projectId: params.project.id,
          complete: false,
          valid: false,
          mode,
        });

        const build = await Build.query(trx).insertAndFetch({
          jobStatus: "pending" as const,
          baseScreenshotBucketId: null,
          externalId: params.parallel ? params.parallel.nonce : null,
          batchCount: params.parallel ? 0 : null,
          projectId: params.project.id,
          name: buildName,
          prNumber: params.prNumber ?? originPullRequest?.number ?? null,
          prHeadCommit: params.prHeadCommit,
          githubPullRequestId: pullRequest?.id ? String(pullRequest?.id) : null,
          originPullRequestId: originPullRequest?.id ?? null,
          baseCommit: params.baseCommit,
          parentCommits: params.parentCommits,
          baseBranch: params.baseBranch,
          baseBranchResolvedFrom: params.baseBranch ? "user" : null,
          compareScreenshotBucketId: bucket.id,
          mode,
          ciProvider: params.ciProvider,
          mergeQueue: params.mergeQueue ?? false,
          argosSdk: params.argosSdk,
          runId: params.runId,
          runAttempt: params.runAttempt,
          type: params.skipped ? "skipped" : null,
          subset: params.subset,
          authSource: params.authSource,
        });

        if (mergeQueuePullRequests.length > 0) {
          await BuildMergeQueueGhPullRequest.query(trx).insert(
            mergeQueuePullRequests.map((pullRequest) => ({
              buildId: build.id,
              githubPullRequestId: pullRequest.id,
            })),
          );
        }

        return build;
      });
    },
    { timeout: 40_000 }, // 40 seconds
  );

  await recordBuildCommit({
    project: params.project,
    sha: commitSha,
    details: params.commitDetails,
  });

  if (pullRequest) {
    await subscribeBuildPullRequestCreator({
      buildId: build.id,
      pullRequest,
    });
  }

  await pushBuildNotification({ buildId: build.id, type: "queued" });

  return build;
}
