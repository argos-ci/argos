import type { AuthViewer } from "@/auth/payload";
import {
  Build,
  Project,
  ScreenshotBucket,
  type BuildScreenshotBucket,
} from "@/database/models";

import { getBuildCommitSha } from "./commit";

/**
 * The other suites a commit produced: one build per name, latest run each, the
 * build's own suite excluded.
 *
 * A commit does not stop at a project boundary. A monorepo wired to several
 * Argos projects leaves one build per project on the same commit, and those are
 * exactly the builds the reviewer still has to go through — so the search spans
 * every project, not just this build's own.
 *
 * Access is re-derived per project rather than assumed from this build: another
 * project only contributes when the viewer is a *member* of it. Being public is
 * deliberately not enough — a commit SHA travels far enough that anyone could
 * otherwise hang a build of their own off someone else's commit and have it
 * offered as the next thing to review. This build's own project is always in
 * scope, since the viewer is already looking at it.
 */
export async function getSiblingBuilds(input: {
  build: Build;
  /** The build's compare bucket, which carries its branch and commit. */
  compareBucket: BuildScreenshotBucket;
  auth: AuthViewer | null;
}): Promise<Build[]> {
  const { build, compareBucket, auth } = input;

  // Without a branch we cannot tell a sibling from any other build that
  // happens to share the commit.
  if (!compareBucket.branch) {
    return [];
  }
  const branch = compareBucket.branch;
  const commit = getBuildCommitSha(build, compareBucket);

  const projectIds = await getReachableProjectIds({
    build,
    branch,
    commit,
    auth,
  });

  // One build per name, per project: a suite that was re-run leaves older
  // builds behind on the same commit, and only its latest run is worth
  // reviewing. The name alone is not the key — two projects of the same
  // monorepo both call their suite `default`.
  const latestPerName = Build.query()
    .select("builds.id")
    .whereIn("builds.id", queryCommitBuildIds({ projectIds, branch, commit }))
    .distinctOn(["builds.projectId", "builds.name"])
    .orderBy("builds.projectId")
    .orderBy("builds.name")
    .orderBy("builds.id", "desc");

  return (
    Build.query()
      .whereIn("builds.id", latestPerName)
      // Told apart by name, not by id: siblings are the commit's *other*
      // suites. Dropping this build's name rather than this build drops its
      // own earlier runs with it — a re-run of one suite is the same suite,
      // and offering it as somewhere else to go would list the same word twice
      // and put a switcher on every build of every re-run commit. Scoped to
      // its project: the same name in another project is another suite.
      .whereNot((qb) => {
        qb.where("builds.projectId", build.projectId).where(
          "builds.name",
          build.name,
        );
      })
      // This build's own project first — the reviewer is already there — then
      // a stable order across the others.
      .orderByRaw(`("builds"."projectId" = ?) desc`, [build.projectId])
      .orderBy("builds.projectId")
      .orderBy("builds.name")
  );
}

/**
 * The builds of a commit on a branch, in the given projects.
 *
 * Not `queryBuilds`, which filters on the branch and on the commit apart: on a
 * branch like `main`, Postgres then reads every bucket the branch ever had, and
 * every build of the project. Here each half starts from an index on the
 * commit, and the branch is only checked on the few builds it finds.
 */
function queryCommitBuildIds(input: {
  projectIds: string[];
  branch: string;
  commit: string;
}) {
  const { projectIds, branch, commit } = input;

  const queryBranchBuilds = () =>
    Build.query()
      .joinRelated("compareScreenshotBucket")
      .select("builds.id")
      .whereIn("builds.projectId", projectIds)
      .whereIn("compareScreenshotBucket.projectId", projectIds)
      .where("compareScreenshotBucket.branch", branch);

  // The two halves of `getBuildCommitSha`. No build is in both.
  return queryBranchBuilds()
    .where("builds.prHeadCommit", commit)
    .unionAll(
      queryBranchBuilds()
        .whereNull("builds.prHeadCommit")
        .where("compareScreenshotBucket.commit", commit),
    );
}

/**
 * The projects whose builds of this commit the viewer may see: this build's
 * own, plus every other project that built the commit and that the viewer is a
 * member of.
 */
async function getReachableProjectIds(input: {
  build: Build;
  branch: string;
  commit: string;
  auth: AuthViewer | null;
}): Promise<string[]> {
  const { build, branch, commit, auth } = input;

  // An anonymous visitor is a member of nothing, so no other project can be
  // reached — skip the lookup entirely.
  if (!auth) {
    return [build.projectId];
  }

  const candidateIds = await getProjectIdsWithCommit({ branch, commit });
  const otherIds = candidateIds.filter((id) => id !== build.projectId);
  if (otherIds.length === 0) {
    return [build.projectId];
  }

  const projects = await Project.queryNotDeleted()
    .whereIn("id", otherIds)
    .withGraphFetched("account");
  const memberOf = await Promise.all(
    projects.map(async (project) => {
      const permissions = await Project.getMembershipPermissions(project, auth);
      return permissions.includes("view") ? project.id : null;
    }),
  );

  return [build.projectId, ...memberOf.filter((id) => id !== null)];
}

/**
 * Every project that has a build on this commit, this build's own included.
 *
 * Both halves of the commit predicate are searched, since neither index covers
 * the other: the head commit of a pull request build sits on
 * `builds."prHeadCommit"`, while a build that is not from a pull request only
 * carries its commit on the compare bucket.
 */
async function getProjectIdsWithCommit(input: {
  branch: string;
  commit: string;
}): Promise<string[]> {
  const { branch, commit } = input;
  const [buckets, prBuilds] = await Promise.all([
    ScreenshotBucket.query()
      .distinct("projectId")
      .where("commit", commit)
      .where("branch", branch),
    Build.query().distinct("projectId").where("prHeadCommit", commit),
  ]);
  return [
    ...new Set([
      ...buckets.map((bucket) => bucket.projectId),
      ...prBuilds.map((prBuild) => prBuild.projectId),
    ]),
  ];
}
