import {
  BuildMetadata,
  BuildMetadataJsonSchema,
} from "@argos/schemas/build-metadata";
import { BuildStats, BuildStatsSchema } from "@argos/schemas/build-stats";
import type {
  BuildAggregatedStatus,
  BuildConclusion,
  BuildReviewStatus,
  BuildStatus,
} from "@argos/schemas/build-status";
import type { BuildType } from "@argos/schemas/build-type";
import { assertNever } from "@argos/util/assertNever";
import { invariant } from "@argos/util/invariant";
import { raw, ValidationError } from "objection";
import type {
  JSONSchema,
  Pojo,
  QueryContext,
  RelationMappings,
  TransactionOrKnex,
} from "objection";
import z from "zod";

import { AUTH_PROJECT_SOURCES, type AuthProjectSource } from "@/auth/payload";
import config from "@/config";
import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import { Model } from "../util/model";
import { jobModelSchema, JobStatus, timestampsSchema } from "../util/schemas";
import { BuildMergeQueueGhPullRequest } from "./BuildMergeQueueGhPullRequest";
import { BuildReview } from "./BuildReview";
import { BuildShard } from "./BuildShard";
import { Comment } from "./Comment";
import { GithubPullRequest } from "./GithubPullRequest";
import { OriginPullRequest } from "./OriginPullRequest";
import { Project } from "./Project";
import {
  ScreenshotBucket,
  type BuildScreenshotBucket,
} from "./ScreenshotBucket";
import { ScreenshotDiff } from "./ScreenshotDiff";
import { User } from "./User";

export const BUILD_EXPIRATION_DELAY_MS = 2 * 3600 * 1000; // 2 hours

export type BuildMode = "ci" | "monitoring";

const BUILD_ABORT_REASONS = [
  "no-plan",
  "out-of-capacity",
  "spend-limit",
] as const;

/** Why a build was aborted: its account could not take more screenshots. */
export type BuildAbortReason = (typeof BUILD_ABORT_REASONS)[number];

export class Build extends Model {
  static override tableName = "builds";

  static override get jsonAttributes() {
    return ["parentCommits", "metadata", "stats"];
  }

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      jobModelSchema,
      {
        type: "object",
        required: ["compareScreenshotBucketId", "projectId"],
        properties: {
          name: { type: "string", maxLength: 255 },
          baseScreenshotBucketId: { type: ["string", "null"] },
          compareScreenshotBucketId: { type: "string" },
          projectId: { type: "string" },
          number: { type: "integer" },
          externalId: { type: ["string", "null"] },
          batchCount: { type: ["integer", "null"] },
          totalBatch: { type: ["integer", "null"] },
          type: {
            anyOf: [
              { type: "null" },
              {
                type: "string",
                enum: ["reference", "check", "orphan", "skipped"],
              },
            ],
          },
          prNumber: { type: ["integer", "null"] },
          prHeadCommit: { type: ["string", "null"] },
          githubPullRequestId: { type: ["string", "null"] },
          originPullRequestId: { type: ["string", "null"] },
          authSource: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...AUTH_PROJECT_SOURCES] },
            ],
          },
          baseCommit: {
            anyOf: [
              { type: "null" },
              { type: "string", pattern: GIT_COMMIT_SHA_REGEX.source },
            ],
          },
          parentCommits: {
            anyOf: [
              { type: "null" },
              {
                type: "array",
                items: { type: "string", pattern: GIT_COMMIT_SHA_REGEX.source },
              },
            ],
          },
          baseBranch: { type: ["string", "null"] },
          baseBranchResolvedFrom: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: ["user", "pull-request", "project"] },
            ],
          },
          mode: { type: "string", enum: ["ci", "monitoring"] },
          ciProvider: { type: ["string", "null"] },
          argosSdk: { type: ["string", "null"] },
          runId: { type: ["string", "null"] },
          runAttempt: { type: ["integer", "null"] },
          partial: { type: ["boolean", "null"] },
          metadata: {
            anyOf: [BuildMetadataJsonSchema as JSONSchema, { type: "null" }],
          },
          conclusion: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: ["no-changes", "changes-detected"] },
            ],
          },
          stats: {
            anyOf: [
              { type: "null" },
              z.toJSONSchema(BuildStatsSchema) as JSONSchema,
            ],
          },
          finalizedAt: { type: ["string", "null"] },
          concludedAt: { type: ["string", "null"] },
          mergeQueue: { type: "boolean" },
          abortReason: {
            anyOf: [
              { type: "null" },
              { type: "string", enum: [...BUILD_ABORT_REASONS] },
            ],
          },
        },
      },
    ],
  };

  name!: string;
  jobStatus!: JobStatus;
  baseScreenshotBucketId!: string | null;
  compareScreenshotBucketId!: string;
  projectId!: string;
  number!: number;
  externalId!: string | null;
  batchCount!: number | null;
  totalBatch!: number | null;
  type!: BuildType | null;
  prNumber!: number | null;
  prHeadCommit!: string | null;
  githubPullRequestId!: string | null;
  originPullRequestId!: string | null;
  /** The credential that created the build, `null` before it was recorded. */
  authSource!: AuthProjectSource | null;
  baseCommit!: string | null;
  parentCommits!: string[] | null;
  baseBranch!: string | null;
  baseBranchResolvedFrom!: "user" | "pull-request" | "project" | null;
  mode!: BuildMode;
  ciProvider!: string | null;
  argosSdk!: string | null;
  runId!: string | null;
  runAttempt!: number | null;
  /**
   * Set once a partial rerun in GitHub Actions got the shards it did not run
   * again from the previous run attempt.
   */
  partial!: boolean | null;
  metadata!: BuildMetadata | null;
  conclusion!: BuildConclusion | null;
  stats!: BuildStats | null;
  finalizedAt!: string | null;
  concludedAt!: string | null;
  abortReason!: BuildAbortReason | null;
  /**
   * Build has been created in a merge queue.
   * @see https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue
   */
  mergeQueue!: boolean;
  /**
   * Indicates whether this build contains only a subset of screenshots.
   */
  subset!: boolean;

  static override get relationMappings(): RelationMappings {
    return {
      baseScreenshotBucket: {
        relation: Model.BelongsToOneRelation,
        modelClass: ScreenshotBucket,
        join: {
          from: "builds.baseScreenshotBucketId",
          to: "screenshot_buckets.id",
        },
      },
      compareScreenshotBucket: {
        relation: Model.BelongsToOneRelation,
        modelClass: ScreenshotBucket,
        join: {
          from: "builds.compareScreenshotBucketId",
          to: "screenshot_buckets.id",
        },
      },
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: {
          from: "builds.projectId",
          to: "projects.id",
        },
      },
      screenshotDiffs: {
        relation: Model.HasManyRelation,
        modelClass: ScreenshotDiff,
        join: {
          from: "builds.id",
          to: "screenshot_diffs.buildId",
        },
      },
      pullRequest: {
        relation: Model.BelongsToOneRelation,
        modelClass: GithubPullRequest,
        join: {
          from: "builds.githubPullRequestId",
          to: "github_pull_requests.id",
        },
      },
      originPullRequest: {
        relation: Model.BelongsToOneRelation,
        modelClass: OriginPullRequest,
        join: {
          from: "builds.originPullRequestId",
          to: "origin_pull_requests.id",
        },
      },
      mergeQueueGhPullRequests: {
        relation: Model.HasManyRelation,
        modelClass: BuildMergeQueueGhPullRequest,
        join: {
          from: "builds.id",
          to: "build_merge_queue_gh_pull_requests.buildId",
        },
      },
      shards: {
        relation: Model.HasManyRelation,
        modelClass: BuildShard,
        join: {
          from: "builds.id",
          to: "build_shards.buildId",
        },
      },
      comments: {
        relation: Model.HasManyRelation,
        modelClass: Comment,
        join: {
          from: "builds.id",
          to: "comments.buildId",
        },
      },
    };
  }

  baseScreenshotBucket?: BuildScreenshotBucket | null;
  compareScreenshotBucket?: BuildScreenshotBucket;
  project?: Project;
  screenshotDiffs?: ScreenshotDiff[];
  pullRequest?: GithubPullRequest | null;
  originPullRequest?: OriginPullRequest | null;
  mergeQueueGhPullRequests?: BuildMergeQueueGhPullRequest[];
  shards?: BuildShard[];
  comments?: Comment[];

  override $afterValidate(json: Pojo) {
    if (
      json["baseScreenshotBucketId"] &&
      json["baseScreenshotBucketId"] === json["compareScreenshotBucketId"]
    ) {
      throw new ValidationError({
        type: "ModelValidation",
        message:
          "The base screenshot bucket should be different to the compare one.",
      });
    }
  }

  override async $beforeInsert(queryContext: QueryContext) {
    super.$beforeInsert(queryContext);
    await this.$allocateNumber(queryContext);
  }

  /**
   * Allocate the build number from the project's counter.
   *
   * The number is user-facing — it is the build's URL — and unique per project
   * (`builds_projectid_number_unique`). It used to be allocated inline with
   * `max(number) + 1`, which two concurrent inserts could resolve to the same
   * value. `UPDATE ... RETURNING` is atomic: the row lock on the project
   * serializes concurrent allocations, and the counter never goes backwards
   * when the most recent build is deleted.
   *
   * A caller that sets `number` itself (seeds, fixtures) pushes the counter
   * forward instead, so a later allocation cannot collide with it.
   */
  private async $allocateNumber(queryContext: QueryContext) {
    const knex = queryContext.transaction;

    if (this.number !== undefined) {
      await knex.raw(
        'UPDATE projects SET "buildNumber" = GREATEST("buildNumber", ?) WHERE id = ?',
        [this.number, this.projectId],
      );
      return;
    }

    const result = await knex.raw<{ rows: { buildNumber: number }[] }>(
      'UPDATE projects SET "buildNumber" = "buildNumber" + 1 WHERE id = ? RETURNING "buildNumber"',
      [this.projectId],
    );
    const row = result.rows[0];
    invariant(row, `Project ${this.projectId} not found, cannot number build`);
    this.number = row.buildNumber;
  }

  override $afterInsert(queryContext: QueryContext) {
    super.$afterInsert(queryContext);
    return this.reload(queryContext);
  }

  /**
   * Get screenshot diffs statuses for each build.
   */
  static async getScreenshotDiffsStatuses(
    buildIds: string[],
    options?: {
      /**
       * If provided, we consider these screenshot diffs as completed.
       */
      completedScreenshotDiffIds?: string[] | undefined;
    },
  ) {
    const screenshotDiffs = buildIds.length
      ? await ScreenshotDiff.query()
          .select("buildId", "jobStatus")
          .whereIn("buildId", buildIds)
          .where((qb) => {
            if (options?.completedScreenshotDiffIds?.length) {
              qb.whereNotIn("id", options.completedScreenshotDiffIds);
            }
          })
          .groupBy("buildId", "jobStatus")
      : [];

    return buildIds.map((buildId) => {
      const diffJobStatuses = screenshotDiffs
        .filter((screenshotDiff) => screenshotDiff.buildId === buildId)
        .map(({ jobStatus }) => jobStatus);

      if (diffJobStatuses.includes("error")) {
        return "error";
      }

      if (
        diffJobStatuses.length === 0 ||
        (diffJobStatuses.length === 1 && diffJobStatuses[0] === "complete")
      ) {
        return "complete";
      }

      return "progress";
    });
  }

  /**
   * Get status of the build.
   * Aggregate statuses from screenshot diffs.
   */
  static async getStatuses(builds: Build[]): Promise<BuildStatus[]> {
    const unconcludedBuilds = builds
      .filter((build) => build.jobStatus === "complete" && !build.conclusion)
      .map(({ id }) => id);

    const screenshotDiffStatuses =
      await Build.getScreenshotDiffsStatuses(unconcludedBuilds);

    return builds.map((build) => {
      switch (build.jobStatus) {
        case "pending":
        case "progress":
          return Date.now() - new Date(build.createdAt).getTime() >
            BUILD_EXPIRATION_DELAY_MS
            ? ("expired" as const)
            : ("pending" as const);

        case "error":
        case "aborted":
          return build.jobStatus;

        case "complete": {
          const index = unconcludedBuilds.indexOf(build.id);
          // If the build is concluded, we don't need to check the diff status.
          if (index === -1) {
            return build.jobStatus;
          }
          const diffStatus = screenshotDiffStatuses[index];
          invariant(diffStatus, "diff status not found");
          return diffStatus;
        }
        default:
          assertNever(build.jobStatus);
      }
    });
  }

  /**
   * Compute stats for a list of builds.
   */
  static async computeStats(buildIds: string[]): Promise<BuildStats[]> {
    const data = (await ScreenshotDiff.query()
      .whereIn("buildId", buildIds)
      .leftJoinRelated("compareScreenshot")
      .whereNull("compareScreenshot.parentName")
      .select("buildId", raw(`(${ScreenshotDiff.selectDiffStatus}) as status`))
      .count("*")
      .groupBy("status", "buildId")) as unknown as {
      buildId: string;
      status: string;
      count: string;
    }[];

    return buildIds.map((buildId) => {
      return data.reduce(
        (res, input) => {
          if (input.buildId !== buildId) {
            return res;
          }
          return {
            ...res,
            [input.status]: Number(input.count),
            total: Number(input.count) + res.total,
          };
        },
        {
          failure: 0,
          added: 0,
          unchanged: 0,
          changed: 0,
          removed: 0,
          total: 0,
          retryFailure: 0,
          ignored: 0,
        },
      );
    });
  }

  /**
   * Get the conclusion of builds.
   */
  static async computeConclusion(build: Build): Promise<BuildConclusion> {
    const buildsDiffCount = await ScreenshotDiff.query()
      .leftJoinRelated("compareScreenshot")
      .whereNull("compareScreenshot.parentName")
      .whereIn(
        raw(ScreenshotDiff.selectDiffStatus),
        // For subset builds, "removed" are ignored.
        build.subset ? ["added", "changed"] : ["added", "changed", "removed"],
      )
      .where("buildId", build.id)
      .resultSize();

    if (buildsDiffCount > 0) {
      return "changes-detected";
    }

    return "no-changes";
  }

  /**
   * Get the review status of builds.
   */
  static async getReviewStatuses(
    builds: Build[],
  ): Promise<(BuildReviewStatus | null)[]> {
    const diffDetectedBuildIds = builds
      .filter((build) => build.conclusion === "changes-detected")
      .map((build) => build.id);

    const reviews = diffDetectedBuildIds.length
      ? await BuildReview.query()
          .select("buildId", "dismissedAt", "state")
          .whereIn("buildId", diffDetectedBuildIds)
          .distinctOn(["buildId", "userId"])
          .orderBy("buildId")
          .orderBy("userId")
          .orderBy("createdAt", "desc")
          .orderBy("id", "desc")
      : [];

    const reviewStatusByBuildId = reviews.reduce<
      Map<string, BuildReviewStatus>
    >((map, review) => {
      if (review.dismissedAt) {
        return map;
      }

      const currentStatus = map.get(review.buildId);
      if (currentStatus === "rejected") {
        return map;
      }

      switch (review.state) {
        case "rejected":
          map.set(review.buildId, "rejected");
          break;
        case "approved":
          if (!currentStatus) {
            map.set(review.buildId, "accepted");
          }
          break;
        case "commented":
        case "pending":
          break;
        default:
          assertNever(review.state);
      }

      return map;
    }, new Map());

    return builds.map((build) => {
      if (build.conclusion !== "changes-detected") {
        return null;
      }

      return reviewStatusByBuildId.get(build.id) ?? null;
    });
  }

  static getUsers(buildId: string, { trx }: { trx?: TransactionOrKnex } = {}) {
    return User.query(trx)
      .leftJoinRelated(
        "[account.projects.builds, teams.account.projects.builds]",
      )
      .where("account:projects:builds.id", buildId)
      .orWhere("teams:account:projects:builds.id", buildId);
  }

  getUsers(options?: { trx?: TransactionOrKnex }) {
    return Build.getUsers(this.id, options);
  }

  async getUrl({ trx }: { trx?: TransactionOrKnex } = {}) {
    const { project } = await this.$fetchGraph("project.account", {
      skipFetched: true,
      ...(trx ? { transaction: trx } : {}),
    });

    const pathname = `/${project.account.slug}/${project.name}/builds/${this.number}`;

    return `${config.get("server.url")}${pathname}`;
  }

  static async getAggregatedBuildStatuses(
    builds: Build[],
  ): Promise<BuildAggregatedStatus[]> {
    const [statuses, reviewStatuses] = await Promise.all([
      Build.getStatuses(builds),
      Build.getReviewStatuses(builds),
    ]);
    return builds.map((build, index) => {
      if (reviewStatuses[index]) {
        return reviewStatuses[index];
      }
      if (build.conclusion) {
        return build.conclusion;
      }
      invariant(statuses[index], "status should be fetched");
      // A progress status at this point means that the build has just been
      // completed while the status was being fetched.
      // So we consider it as progress.
      if (statuses[index] === "complete") {
        return "progress";
      }

      return statuses[index];
    });
  }

  /**
   * To be used in a `Build.query().whereExists` clause.
   */
  static submittedReviewQuery() {
    return Build.latestUserReviewsQuery()
      .whereNull("build_reviews.dismissedAt")
      .whereIn("build_reviews.state", ["approved", "rejected"]);
  }

  static acceptedReviewQuery() {
    return Build.latestUserReviewsQuery()
      .whereNull("build_reviews.dismissedAt")
      .where("build_reviews.state", "approved")
      .whereNotExists(Build.rejectedReviewQuery());
  }

  static rejectedReviewQuery() {
    return Build.latestUserReviewsQuery()
      .whereNull("build_reviews.dismissedAt")
      .where("build_reviews.state", "rejected");
  }

  static latestUserReviewsQuery() {
    return BuildReview.query()
      .select(1)
      .whereRaw('build_reviews."buildId" = "builds"."id"')
      .whereRaw(`"build_reviews"."id" IN (
        SELECT DISTINCT ON ("latest_build_reviews"."userId")
          "latest_build_reviews"."id"
        FROM "build_reviews" AS "latest_build_reviews"
        WHERE "latest_build_reviews"."buildId" = "builds"."id"
        ORDER BY
          "latest_build_reviews"."userId",
          "latest_build_reviews"."createdAt" DESC,
          "latest_build_reviews"."id" DESC
      )`);
  }

  /**
   * Get stats.
   * We ensure all values are present and the type is correct.
   */
  getStats() {
    const { stats } = this;
    if (!stats) {
      return null;
    }
    return {
      total: stats.total ?? 0,
      failure: stats.failure ?? 0,
      changed: stats.changed ?? 0,
      added: stats.added ?? 0,
      removed: stats.removed ?? 0,
      unchanged: stats.unchanged ?? 0,
      retryFailure: stats.retryFailure ?? 0,
      ignored: stats.ignored ?? 0,
    };
  }
}
