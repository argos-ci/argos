import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";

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
import { checkIsBlockedBySpendLimit } from "@/database/services/spend-limit";
import { getOrCreatePullRequest } from "@/github-pull-request/create";
import { sendPlanLimitAlert } from "@/notification/plan-limit";
import {
  getOrCreateOriginPullRequest,
  resolveOriginPullRequestNumber,
} from "@/origin-pull-request";
import { endTrialToUnlockUsage } from "@/stripe";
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
  const account = await params.project.$relatedQuery("account");
  invariant(account, "Account should be fetched");

  const manager = account.$getSubscriptionManager();
  const [plan, outOfCapacityReason, isBlockedBySpendLimit] = await Promise.all([
    manager.getPlan(),
    manager.checkIsOutOfCapacity(),
    checkIsBlockedBySpendLimit(account),
  ]);

  if (account.type === "team" && !plan) {
    throw boom(
      402,
      `Build rejected: subscribe to a Pro plan to use Team features.`,
    );
  }

  void sendPlanLimitAlert(account);

  switch (outOfCapacityReason) {
    case null: {
      break;
    }
    case "trialing": {
      // The screenshots consumed during a trial period are never billed by
      // Stripe. Once the included ones are exhausted, the trial is ended to
      // make the usage billable, which also starts a fresh billing period.
      const trialEnded = await endTrialToUnlockUsage(account);
      if (trialEnded) {
        break;
      }
      throw boom(
        402,
        `You have reached the maximum screenshot capacity of your ${plan ? `${plan.displayName} Plan` : "Plan"} trial. Please upgrade your Plan.`,
      );
    }
    case "flat-rate":
      throw boom(
        402,
        `You have reached the maximum screenshot capacity included in your ${plan ? `${plan.displayName} Plan` : "Plan"}. Please upgrade your Plan.`,
      );
    default:
      assertNever(outOfCapacityReason);
  }

  if (isBlockedBySpendLimit) {
    const spendLimit = account.meteredSpendLimitByPeriod;
    invariant(
      spendLimit !== null,
      "If we are over the spend limit, it should be set",
    );
    const subscription = await manager.getActiveSubscription();
    invariant(
      subscription,
      "A subscription should be active if we are over the spend limit",
    );
    const currency = subscription.currency;
    invariant(
      currency,
      "A currency should be set if we are over the spend limit",
    );
    const formatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    });
    throw boom(
      402,
      `You have reached the spend limit of ${formatter.format(spendLimit)} for this billing period. Ask a owner to update the limit in your Team settings.`,
    );
  }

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
        if (!params.project.githubRepositoryId) {
          return null;
        }
        return getOrCreatePullRequest({
          githubRepositoryId: params.project.githubRepositoryId,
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
        if (mergeQueuePrNumbers.length === 0) {
          return [];
        }
        const { githubRepositoryId } = params.project;
        invariant(githubRepositoryId, "Checked before");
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
