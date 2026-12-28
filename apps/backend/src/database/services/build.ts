import type { BuildAggregatedStatus } from "@argos/schemas/build-status";
import type { BuildType } from "@argos/schemas/build-type";

import { knex } from "@/database";
import {
  Build,
  BUILD_EXPIRATION_DELAY_MS,
  GithubAccount,
  GithubPullRequest,
  Project,
  ScreenshotBucket,
} from "@/database/models";
import { escapeLikePattern } from "@/database/util/like";
import { getCommitShaPrefix } from "@/util/validation";

export type BuildsFilters = {
  /**
   * Filter by exact build name.
   */
  name?: string | null | undefined;
  /**
   * Filter by build type (builds without a type always match).
   */
  type?: BuildType[] | null | undefined;
  /**
   * Filter by aggregated build status.
   */
  status?: BuildAggregatedStatus[] | null | undefined;
  /**
   * Filter by the GitHub login of the person who opened the pull request.
   */
  author?: string | null | undefined;
  /**
   * Search in build name, branch (substring) and commit (prefix, when the
   * input looks like a SHA).
   */
  search?: string | null | undefined;
  /**
   * Filter by exact head branch.
   */
  branch?: string | null | undefined;
  /**
   * Filter by exact head commit: matches `prHeadCommit`, or the compare
   * screenshot bucket commit when `prHeadCommit` is not set.
   */
  commit?: string | null | undefined;
};

/**
 * A `search` filter turned into predicates Postgres can serve from an index,
 * by {@link resolveBuildsFilters}.
 *
 * The search is a disjunction — a build matches on its name, on its branch or
 * on its commit — and Postgres can only index a disjunction when *every* arm
 * of it is indexable. A single `ILIKE '%…%'`, or a single arm it has to
 * evaluate as a subplan, drops the whole thing to a filter and makes it read
 * every build of the project. So the two set-valued arms are resolved to the
 * values they actually stand for, which turns them into equality lookups and
 * lets the arms that match nothing disappear entirely.
 */
type ResolvedBuildsSearch = {
  /** The escaped `%…%` pattern, for the arms that fall back to `ILIKE`. */
  pattern: string;
  /** The searched commit, when the input looks like a SHA. */
  sha: string | null;
  /**
   * The build names of the projects matching the pattern, or `null` when a
   * project has more distinct names than {@link SEARCH_NAMES_LIMIT}.
   */
  names: string[] | null;
  /**
   * The ids of the compare buckets matching the pattern, or `null` when they
   * are past {@link SEARCH_BUCKETS_LIMIT}.
   */
  bucketIds: string[] | null;
};

export type ResolvedBuildsFilters = Omit<BuildsFilters, "search"> & {
  search?: ResolvedBuildsSearch | null | undefined;
};

/**
 * How many distinct build names a project may have before the name arm of a
 * search gives up and matches with `ILIKE` instead.
 *
 * A project has a handful — one per test suite — so a project past this is
 * not one the resolution below was meant for.
 */
const SEARCH_NAMES_LIMIT = 200;

/**
 * How many compare buckets a search may match before their ids stop being
 * inlined in the build query and a subquery is used instead.
 *
 * Past it the search matches a large share of the project, so the disjunction
 * no longer needs to be indexable: whatever the caller is after, it finds it
 * in the first rows it reads.
 */
const SEARCH_BUCKETS_LIMIT = 1000;

/**
 * How many distinct build names {@link getProjectBuildNames} returns before it
 * stops enumerating.
 */
const PROJECT_NAMES_LIMIT = 1000;

/**
 * Resolve the filters {@link queryBuilds} cannot turn into an indexable
 * predicate on its own. Only `search` needs it; anything else is passed
 * through untouched.
 */
export async function resolveBuildsFilters(input: {
  projectId: string | string[];
  filters?: BuildsFilters | null;
  /**
   * The points at which the search stops resolving an arm and falls back to
   * matching it in the build query. Overridable so tests can reach those
   * fallbacks, which the defaults put far out of reach of any fixture.
   */
  limits?: { names?: number; buckets?: number } | undefined;
}): Promise<ResolvedBuildsFilters | null> {
  const { filters } = input;
  if (!filters) {
    return null;
  }

  const search = filters.search?.trim();
  if (!search) {
    return { ...filters, search: null };
  }

  const projectIds = toProjectIds(input.projectId);
  const sha = getCommitShaPrefix(search);
  const pattern = `%${escapeLikePattern(search)}%`;
  const [matchingNames, bucketIds] = await Promise.all([
    findDistinctBuildNames({
      projectIds,
      pattern,
      limit: input.limits?.names ?? SEARCH_NAMES_LIMIT,
    }),
    findMatchingBucketIds({
      projectIds,
      pattern,
      sha,
      limit: input.limits?.buckets ?? SEARCH_BUCKETS_LIMIT,
    }),
  ]);
  // Past the limit the names were not all read, so the ones that came back
  // are not the whole answer: match the pattern in the build query instead.
  const names = matchingNames.capped ? null : matchingNames.names;

  return { ...filters, search: { pattern, sha, names, bucketIds } };
}

/**
 * The distinct names of the builds of `projectIds`, read with a loose index
 * scan over `builds_projectid_name_createdat_idx`: one descent per distinct
 * name, instead of reading the projects' builds to collect them.
 *
 * `capped` says the walk stopped at `limit` with names still to come, so
 * `names` is a prefix rather than the whole set.
 *
 * With `pattern`, only the names matching it are returned — the match is left
 * to Postgres so it means exactly what `ILIKE` means in the build query.
 * With `since`, only the names a build carried since then.
 */
async function findDistinctBuildNames(input: {
  projectIds: string[];
  pattern?: string | undefined;
  since?: Date | undefined;
  limit: number;
}): Promise<{ names: string[]; capped: boolean }> {
  const { projectIds, pattern, since, limit } = input;
  if (projectIds.length === 0) {
    return { names: [], capped: false };
  }

  // One statement for every project rather than one each: the filters run on
  // every keystroke of a search, and `Project.builds` resolves once per
  // project.
  const bindings: (string | Date | number)[] = [...projectIds];
  const projectRows = projectIds.map(() => "(?::bigint)").join(", ");
  const matched = pattern ? `"dn"."name" ilike ?` : "true";
  if (pattern) {
    bindings.push(pattern);
  }
  const seenSince = since
    ? `and exists (
         select 1 from "builds" as "rb"
         where "rb"."projectId" = "dn"."projectId"
           and "rb"."name" = "dn"."name"
           and "rb"."createdAt" > ?
       )`
    : "";
  if (since) {
    bindings.push(since);
  }
  bindings.push(limit + 1);

  const result = await knex.raw<{ rows: { name: string; matched: boolean }[] }>(
    `with recursive "dn" as (
        select
          "p"."projectId" as "projectId",
          (
            select "b"."name" from "builds" as "b"
            where "b"."projectId" = "p"."projectId"
            order by "b"."name" limit 1
          ) as "name"
        from (values ${projectRows}) as "p"("projectId")
        union all
        select
          "dn"."projectId",
          (
            select "b"."name" from "builds" as "b"
            where "b"."projectId" = "dn"."projectId" and "b"."name" > "dn"."name"
            order by "b"."name" limit 1
          )
        from "dn"
        where "dn"."name" is not null
      )
      select "dn"."name", ${matched} as "matched"
      from "dn"
      where "dn"."name" is not null ${seenSince}
      limit ?`,
    bindings,
  );

  const rows = result.rows;
  return {
    names: Array.from(
      new Set(rows.filter((row) => row.matched).map((row) => row.name)),
    ),
    capped: rows.length > limit,
  };
}

/**
 * The distinct names of the builds `projectId` produced since `since`.
 */
export async function getProjectBuildNames(input: {
  projectId: string;
  since: Date;
}): Promise<string[]> {
  const { names } = await findDistinctBuildNames({
    projectIds: [input.projectId],
    since: input.since,
    limit: PROJECT_NAMES_LIMIT,
  });
  return names;
}

/**
 * The GitHub accounts that opened a pull request on the repository of a project
 * since `since`, by name.
 */
export async function getProjectPullRequestAuthors(input: {
  githubRepositoryId: string;
  since: Date;
}): Promise<GithubAccount[]> {
  return GithubAccount.query()
    .whereIn(
      "id",
      GithubPullRequest.query()
        .distinct("creatorId")
        .where("githubRepositoryId", input.githubRepositoryId)
        .where("createdAt", ">", input.since.toISOString()),
    )
    .orderByRaw(`lower(coalesce(nullif("name", ''), "login"))`);
}

/**
 * The ids of the compare buckets of `projectIds` matching `pattern`, or `null`
 * when there are more than `limit` of them.
 */
async function findMatchingBucketIds(input: {
  projectIds: string[];
  pattern: string;
  sha: string | null;
  limit: number;
}): Promise<string[] | null> {
  const { projectIds, pattern, sha, limit } = input;
  const buckets = await ScreenshotBucket.query()
    .select("id")
    .whereIn("projectId", projectIds)
    .where((qb) => {
      qb.whereILike("branch", pattern);
      if (sha) {
        qb.orWhereLike("commit", `${sha}%`);
      }
    })
    .limit(limit + 1);
  if (buckets.length > limit) {
    return null;
  }
  return buckets.map((bucket) => bucket.id);
}

function toProjectIds(projectId: string | string[]): string[] {
  return Array.isArray(projectId) ? projectId : [projectId];
}

/**
 * Build a query matching the builds of a project — or of several, when the
 * caller spans projects, as the sibling builds of a commit do — with optional
 * filters applied. The returned query has no ordering or pagination, callers
 * are expected to apply their own.
 *
 * Branch and commit predicates go through project-scoped subqueries on
 * `screenshot_buckets` instead of a join, so they stay indexable on
 * projects with a large number of builds.
 *
 * A `search` filter has to go through {@link resolveBuildsFilters} first.
 */
export function queryBuilds(input: {
  projectId: string | string[];
  filters?: ResolvedBuildsFilters | null;
}) {
  const { filters } = input;
  const projectIds = Array.isArray(input.projectId)
    ? input.projectId
    : [input.projectId];
  const projectBucketsQuery = () =>
    ScreenshotBucket.query().select("id").whereIn("projectId", projectIds);

  return Build.query()
    .whereIn("builds.projectId", projectIds)
    .where((query) => {
      if (filters?.name) {
        query.where("builds.name", filters.name);
      }

      const author = filters?.author;
      if (author) {
        query.whereIn(
          "builds.githubPullRequestId",
          GithubPullRequest.query()
            .select("id")
            .whereIn(
              "githubRepositoryId",
              Project.query()
                .select("githubRepositoryId")
                .whereIn("id", projectIds),
            )
            .where(
              "creatorId",
              GithubAccount.query().select("id").where("login", author),
            ),
        );
      }

      const branch = filters?.branch;
      if (branch) {
        query.whereIn(
          "builds.compareScreenshotBucketId",
          projectBucketsQuery().where("branch", branch),
        );
      }

      const commit = filters?.commit;
      if (commit) {
        query.where((qb) => {
          qb.where("builds.prHeadCommit", commit).orWhere((sub) => {
            sub
              .whereNull("builds.prHeadCommit")
              .whereIn(
                "builds.compareScreenshotBucketId",
                projectBucketsQuery().where("commit", commit),
              );
          });
        });
      }

      const search = filters?.search;
      if (search) {
        const { names, bucketIds, sha, pattern } = search;
        const hasNameArm = names === null || names.length > 0;
        const hasBucketArm = bucketIds === null || bucketIds.length > 0;
        // A subquery inside an `OR` is what made this filter read every build
        // of the project: Postgres cannot turn it into a semi-join there, so
        // it hashes every bucket the pattern matches — or, in a parallel plan,
        // re-runs it per row — before it looks at a single build. On its own
        // the subquery does flatten, so how the bucket arm is written depends
        // on what it sits next to.
        const isBucketArmAlone = !hasNameArm && !sha;

        if (!hasNameArm && !hasBucketArm && !sha) {
          // Nothing in the project matches: say so, rather than go looking.
          query.whereRaw("false");
        } else {
          query.where((qb) => {
            if (names === null) {
              qb.orWhereILike("builds.name", pattern);
            } else if (names.length > 0) {
              qb.orWhereIn("builds.name", names);
            }

            if (bucketIds !== null) {
              if (bucketIds.length > 0) {
                qb.orWhereIn("builds.compareScreenshotBucketId", bucketIds);
              }
            } else if (isBucketArmAlone) {
              qb.orWhereIn(
                "builds.compareScreenshotBucketId",
                projectBucketsQuery().where((bucketQb) => {
                  bucketQb.whereILike("branch", pattern);
                  if (sha) {
                    bucketQb.orWhereLike("commit", `${sha}%`);
                  }
                }),
              );
            } else {
              // Too many buckets to list, and something to be OR-ed with:
              // read the bucket per build instead. One primary key lookup a
              // row is nothing next to a pattern this wide — it is matched by
              // so many builds that a page of them is found in the first rows
              // read. Scoped to the projects like the two arms above, so all
              // three stand for the same set of buckets.
              const projectArray = projectIds.map(() => "?").join(", ");
              qb.orWhereRaw(
                `(select ${sha ? `"sb"."branch" ilike ? or "sb"."commit" like ?` : `"sb"."branch" ilike ?`}
                    from "screenshot_buckets" as "sb"
                    where "sb"."id" = "builds"."compareScreenshotBucketId"
                      and "sb"."projectId" = any(array[${projectArray}]::bigint[]))`,
                sha
                  ? [pattern, `${sha}%`, ...projectIds]
                  : [pattern, ...projectIds],
              );
            }

            if (sha) {
              qb.orWhereLike("builds.prHeadCommit", `${sha}%`);
            }
          });
        }
      }

      const type = filters?.type;
      if (type) {
        query.where((qb) => {
          qb.whereIn("builds.type", type).orWhereNull("builds.type");
        });
      }

      const status = filters?.status;
      if (status) {
        query.where((qb) => {
          // Job status check
          if (!status.includes("aborted")) {
            qb.whereNot("jobStatus", "aborted");
          }

          if (!status.includes("error")) {
            qb.whereNot("jobStatus", "error");
          }

          if (!status.includes("expired")) {
            qb.whereNot((qb) => {
              qb.whereIn("jobStatus", ["progress", "pending"]).whereRaw(
                `now() - "builds"."createdAt" > interval '${BUILD_EXPIRATION_DELAY_MS} milliseconds'`,
              );
            });
          }

          if (!status.includes("progress")) {
            qb.whereNot((qb) => {
              qb.where((qb) =>
                // Job is in progress
                // or job is complete without a conclusion, we assume it's in progress
                qb
                  .where("jobStatus", "progress")
                  .orWhere((qb) =>
                    qb.where("jobStatus", "complete").whereNull("conclusion"),
                  ),
              ).whereRaw(
                `now() - "builds"."createdAt" < interval '${BUILD_EXPIRATION_DELAY_MS} milliseconds'`,
              );
            });
          }

          if (!status.includes("pending")) {
            qb.whereNot((qb) => {
              qb.where("jobStatus", "pending").whereRaw(
                `now() - "builds"."createdAt" < interval '${BUILD_EXPIRATION_DELAY_MS} milliseconds'`,
              );
            });
          }

          if (!status.includes("accepted")) {
            qb.whereNotExists(Build.acceptedReviewQuery());
          }

          if (!status.includes("rejected")) {
            qb.whereNotExists(Build.rejectedReviewQuery());
          }

          if (!status.includes("changes-detected")) {
            qb.where((qb) => {
              qb.whereNot("conclusion", "changes-detected")
                .orWhereNull("conclusion")
                .orWhereExists(Build.submittedReviewQuery());
            });
          }

          if (!status.includes("no-changes")) {
            qb.where((qb) => {
              qb.whereNot("conclusion", "no-changes")
                .orWhereNull("conclusion")
                .orWhereExists(Build.submittedReviewQuery());
            });
          }
        });
      }
    });
}
