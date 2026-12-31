import { invariant } from "@argos/util/invariant";

import {
  Build,
  checkIsBuildScreenshotBucket,
  GithubPullRequest,
  OriginPullRequest,
  ScreenshotBucket,
  type BuildMode,
  type BuildScreenshotBucket,
} from "@/database/models";

/**
 * Get the base bucket for a build and a commit.
 */
export async function getBaseBucketForBuildAndCommit(
  build: Build,
  commit: string,
  options?: QueryBaseBucketOptions,
) {
  const bucket = await queryBaseBucket(build, options).findOne((qb) => {
    // Try to find a bucket for the commit
    qb.where("commit", commit)
      // Try to find a build by "prHeadCommit"
      // If build is triggered by a pull request,
      // then the relevant commit is "prHeadCommit"
      .orWhereIn(
        "id",
        Build.query().select("compareScreenshotBucketId").findOne({
          projectId: build.projectId,
          name: build.name,
          prHeadCommit: commit,
          mode: build.mode,
        }),
      );
  });
  return bucket ?? null;
}

type QueryBaseBucketOptions = {
  /**
   * Only return buckets from approved builds.
   */
  approved?: true | undefined;
  /**
   * A branch whose builds count as approved: the head branch of the pull
   * request a stacked one builds on, still in review.
   */
  exemptBranch?: string | null | undefined;
};

/**
 * Query the builds eligible to be used as a baseline.
 *
 * These are the intrinsic (per-build) criteria mirrored by
 * `baselineEligibility.ts`. Commit ancestry is not handled here as it depends
 * on the build being compared against.
 *
 * Columns are qualified with the `builds` table so the query can safely be
 * used both as a sub-query and joined to other relations.
 */
export function queryEligibleBaselineBuilds(args: {
  projectId: string;
  name: string;
  mode: BuildMode;
  /**
   * Only return approved builds (reference, orphan, or a check with an
   * approved review or a merged pull request).
   */
  approved?: boolean | undefined;
  exemptBranch?: QueryBaseBucketOptions["exemptBranch"];
}) {
  const query = Build.query()
    .where("builds.projectId", args.projectId)
    .where("builds.name", args.name)
    .where("builds.mode", args.mode)
    .where("builds.jobStatus", "complete")
    .where("builds.subset", false)
    .whereNot("builds.type", "skipped")
    // A build with an active (non-dismissed) rejection can never be used as a
    // baseline, whatever its type and even when an explicit approval is not
    // required (auto-approved base branches).
    .whereNotExists(Build.rejectedReviewQuery());

  if (args.approved) {
    query.where((qb) => {
      // We consider as approved:
      // - reference (auto-approved)
      // - orphans
      // - checks that have an approved review or a merged pull request
      // - builds of the exempt branch
      qb.whereIn("builds.type", ["reference", "orphan"]).orWhere((qb) => {
        qb.where("builds.type", "check").where((qb) =>
          qb
            // An approved review exists
            .whereExists(Build.acceptedReviewQuery())
            // Or the associated pull request is merged, whichever provider
            // it comes from.
            .orWhereExists(
              GithubPullRequest.query()
                .whereRaw(
                  'builds."githubPullRequestId" = github_pull_requests."id"',
                )
                .where("merged", true),
            )
            .orWhereExists(
              OriginPullRequest.query()
                .whereRaw(
                  'builds."originPullRequestId" = origin_pull_requests."id"',
                )
                .where("merged", true),
            ),
        );
      });
      if (args.exemptBranch) {
        qb.orWhereExists(
          ScreenshotBucket.query()
            .whereRaw(
              'screenshot_buckets."id" = builds."compareScreenshotBucketId"',
            )
            .where("screenshot_buckets.branch", args.exemptBranch),
        );
      }
    });
  }

  return query;
}

/**
 * Query the base bucket from a build.
 */
function queryBaseBucket(build: Build, options?: QueryBaseBucketOptions) {
  const query = ScreenshotBucket.query()
    .where({
      projectId: build.projectId,
      name: build.name,
      complete: true,
      valid: true,
      mode: build.mode,
    })
    .orderBy("id", "desc");

  const buildQuery = queryEligibleBaselineBuilds({
    projectId: build.projectId,
    name: build.name,
    mode: build.mode,
    approved: options?.approved,
    exemptBranch: options?.exemptBranch,
  })
    .select("compareScreenshotBucketId")
    .whereNot("builds.id", build.id);

  query.whereIn("id", buildQuery);

  return query;
}

/**
 * Get the base bucket from a previous approved build on the same commit and
 * branch as the compared bucket.
 *
 * Used as a last resort when no other baseline is found: two builds run on the
 * same commit and branch (typically while setting up Argos locally) are
 * compared with each other instead of both ending up orphans.
 */
export async function getSameCommitBaseBucket(
  build: Build,
  compareScreenshotBucket: BuildScreenshotBucket,
) {
  const bucket = await queryBaseBucket(build, { approved: true }).findOne({
    commit: compareScreenshotBucket.commit,
    branch: compareScreenshotBucket.branch,
  });
  return bucket ?? null;
}

/**
 * VALUES clause pairing each commit with its position in the list, for a join
 * that ranks matches by that position.
 *
 * The position is cast: a bound parameter reaches Postgres untyped, and a VALUES
 * list resolves an untyped column as text, so "10" sorts before "2". Every list
 * shorter than ten commits orders the same either way, which is how this went
 * unnoticed - the candidate lists in production run to hundreds.
 */
function rankedValuesClause(shas: string[]): string {
  return shas.map(() => "(?, ?::int)").join(",");
}

/**
 * Bindings for {@link rankedValuesClause}: each commit followed by its position.
 */
function rankedBindings(shas: string[]): (string | number)[] {
  return shas.flatMap((sha, index) => [sha, index]);
}

/**
 * Get the bucket from a list of commits, ordered by the order of the commits.
 *
 * A pull request build is matched on its head commit too (`prHeadCommit`): CI
 * running on `pull_request` events builds a merge commit no branch contains.
 */
export async function getBucketFromCommits(
  args: {
    shas: string[];
    build: Build;
  } & QueryBaseBucketOptions,
) {
  const { shas, build, ...options } = args;
  if (shas.length === 0) {
    return null;
  }
  const [bucket, prHeadBuild] = await Promise.all([
    queryBaseBucket(build, options)
      .whereIn("commit", shas)
      .joinRaw(
        `join (values ${rankedValuesClause(shas)}) as ordering(sha, rank) on commit = ordering.sha`,
        rankedBindings(shas),
      )
      // queryBaseBucket orders by id to pick the latest bucket of a commit.
      // Here the position has to decide first, the id only settles ties within
      // one commit - appended after an existing order, it would never get a
      // say.
      .clearOrder()
      .orderBy("ordering.rank")
      .orderBy("id", "desc")
      .first(),
    queryEligibleBaselineBuilds({
      projectId: build.projectId,
      name: build.name,
      mode: build.mode,
      ...options,
    })
      .whereNot("builds.id", build.id)
      .joinRelated("compareScreenshotBucket")
      .where("compareScreenshotBucket.complete", true)
      .where("compareScreenshotBucket.valid", true)
      .whereIn("builds.prHeadCommit", shas)
      .joinRaw(
        `join (values ${rankedValuesClause(shas)}) as ordering(sha, rank) on builds."prHeadCommit" = ordering.sha`,
        rankedBindings(shas),
      )
      .select("builds.compareScreenshotBucketId", "builds.prHeadCommit")
      .orderBy("ordering.rank")
      .orderBy("builds.compareScreenshotBucketId", "desc")
      .first(),
  ]);
  invariant(
    !bucket || checkIsBuildScreenshotBucket(bucket),
    "A build's screenshot bucket was cleared",
  );
  if (
    prHeadBuild?.prHeadCommit &&
    (!bucket ||
      shas.indexOf(prHeadBuild.prHeadCommit) < shas.indexOf(bucket.commit))
  ) {
    const prHeadBucket = await ScreenshotBucket.query().findById(
      prHeadBuild.compareScreenshotBucketId,
    );
    return prHeadBucket ?? null;
  }
  return bucket ?? null;
}

/**
 * Number of commits listed, the starting commit included, when searching its
 * ancestors for a baseline. The CLI searches as far when it resolves the
 * baseline itself, without a Git provider connected.
 */
export const MAX_LISTED_COMMITS = 5000;

/**
 * Get the bucket from the ancestors of a commit, closest first.
 *
 * `pages` lists the commit followed by its ancestors, as a Git provider pages
 * through the history. The commit itself is not a candidate. Pages are pulled
 * one at a time, so the provider is no longer queried once a bucket is found.
 */
export async function getBucketFromAncestors(
  args: {
    pages: AsyncIterable<string[]> | Iterable<string[]>;
    build: Build;
  } & QueryBaseBucketOptions,
) {
  const { pages, ...options } = args;
  let listed = 0;
  for await (const page of pages) {
    const shas = page.slice(0, MAX_LISTED_COMMITS - listed);
    const bucket = await getBucketFromCommits({
      ...options,
      shas: listed === 0 ? shas.slice(1) : shas,
    });
    if (bucket) {
      return bucket;
    }
    listed += shas.length;
    if (listed >= MAX_LISTED_COMMITS) {
      return null;
    }
  }
  return null;
}

/**
 * Find the build eligible to be used as a baseline among a list of commits.
 *
 * Commits are searched in the order they are given: the first commit that has
 * an eligible baseline build wins. When several builds exist for the winning
 * commit, the most recent one is returned. Returns null when none of the
 * commits has an eligible baseline build.
 */
export async function getEligibleBaselineBuildFromCommits(args: {
  projectId: string;
  name: string;
  mode: BuildMode;
  shas: string[];
}): Promise<Build | null> {
  if (args.shas.length === 0) {
    return null;
  }

  const match = await queryEligibleBaselineBuilds({
    projectId: args.projectId,
    name: args.name,
    mode: args.mode,
    approved: true,
  })
    .joinRelated("compareScreenshotBucket")
    // The baseline bucket must be a complete and valid one (tests passed).
    .where("compareScreenshotBucket.complete", true)
    .where("compareScreenshotBucket.valid", true)
    .whereIn("compareScreenshotBucket.commit", args.shas)
    .joinRaw(
      `join (values ${rankedValuesClause(args.shas)}) as ordering(sha, rank) on "compareScreenshotBucket"."commit" = ordering.sha`,
      rankedBindings(args.shas),
    )
    .select("builds.id")
    .orderBy("ordering.rank")
    .orderBy("builds.id", "desc")
    .first();

  if (!match) {
    return null;
  }

  const build = await Build.query()
    .withGraphFetched(
      "[project.account, compareScreenshotBucket, baseScreenshotBucket]",
    )
    .findById(match.id);

  return build ?? null;
}
