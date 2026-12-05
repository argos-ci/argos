import { test as baseTest, beforeEach, describe, expect } from "vitest";

import type { Build, BuildScreenshotBucket, Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { getCIBase, type GetCIBaseArgs } from "./base";

const HEAD_COMMIT = "0000000000000000000000000000000000000000";

type Fixtures = {
  project: Project;
  compareBucket: BuildScreenshotBucket;
  build: Build;
  args: GetCIBaseArgs;
};

/**
 * These tests focus on the path where no git provider (GitHub/GitLab) is
 * detected on the project. In that case we can only rely on the information
 * sent by the build itself: `baseCommit` and `parentCommits`.
 */
const test = baseTest.extend<Fixtures>({
  // A project without any git provider attached.
  project: async ({}, use) => {
    await use(await factory.Project.create({ githubRepositoryId: null }));
  },
  compareBucket: async ({ project }, use) => {
    await use(
      await factory.ScreenshotBucket.create({
        projectId: project.id,
        commit: HEAD_COMMIT,
        branch: "feature",
      }),
    );
  },
  build: async ({ project, compareBucket }, use) => {
    await use(
      await factory.Build.create({
        projectId: project.id,
        compareScreenshotBucketId: compareBucket.id,
        name: "default",
        mode: "ci",
        type: "check",
        baseBranch: null,
        baseCommit: null,
        parentCommits: null,
      }),
    );
  },
  args: async ({ build, compareBucket, project }, use) => {
    await use({
      build,
      compareScreenshotBucket: compareBucket,
      project,
      pullRequest: null,
      context: {
        checkIsAutoApproved: () => false,
        isAutoApprovedBranch: () => false,
      },
    });
  },
});

/**
 * Create an eligible baseline bucket for the project at a given commit, backed
 * by a completed & approved build so it can be picked as a base.
 */
async function createBaseline(project: Project, commit: string) {
  const bucket = await factory.ScreenshotBucket.create({
    projectId: project.id,
    name: "default",
    mode: "ci",
    commit,
  });
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucket.id,
    name: "default",
    mode: "ci",
    type: "check",
    jobStatus: "complete",
  });
  await factory.BuildReview.create({ buildId: build.id, state: "approved" });
  return bucket;
}

/**
 * Create a completed check build that nobody reviewed at a given commit.
 */
async function createUnreviewedBuild(
  project: Project,
  commit: string,
  input: { branch?: string; prHeadCommit?: string } = {},
) {
  const bucket = await factory.ScreenshotBucket.create({
    projectId: project.id,
    name: "default",
    mode: "ci",
    commit,
    ...(input.branch ? { branch: input.branch } : {}),
  });
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucket.id,
    name: "default",
    mode: "ci",
    type: "check",
    jobStatus: "complete",
    prHeadCommit: input.prHeadCommit ?? null,
  });
  return { bucket, build };
}

/**
 * Create a completed build on a given commit and branch, to test the
 * same-commit fallback.
 */
async function createSameCommitBuild(
  project: Project,
  input: {
    commit?: string;
    branch?: string;
    type?: "check" | "orphan" | "reference";
  } = {},
) {
  const { commit = HEAD_COMMIT, branch = "feature", type = "orphan" } = input;
  const bucket = await factory.ScreenshotBucket.create({
    projectId: project.id,
    name: "default",
    mode: "ci",
    commit,
    branch,
  });
  const build = await factory.Build.create({
    projectId: project.id,
    compareScreenshotBucketId: bucket.id,
    name: "default",
    mode: "ci",
    type,
    jobStatus: "complete",
  });
  return { bucket, build };
}

describe("#getCIBase (no git provider)", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  test("returns no base bucket when there is no base commit nor parent commits", async ({
    args,
  }) => {
    const result = await getCIBase(args);
    expect(result.baseBucket).toBeNull();
    expect(result.baseBranch).toBe("main");
    expect(result.baseBranchResolvedFrom).toBe("project");
  });

  test("returns the bucket matching the base commit", async ({
    args,
    build,
    project,
  }) => {
    const baseCommit = "1111111111111111111111111111111111111111";
    const baseBucket = await createBaseline(project, baseCommit);
    await build.$query().patch({ baseCommit });

    const result = await getCIBase(args);
    expect(
      result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
    ).toBe(baseBucket.id);
    // A base commit without a base branch leaves the branch unresolved.
    expect(result.baseBranch).toBeNull();
    expect(result.baseBranchResolvedFrom).toBeNull();
  });

  test("uses parent commits to find a base bucket when there is no base commit", async ({
    args,
    build,
    project,
  }) => {
    const ancestorCommit = "2222222222222222222222222222222222222222";
    const baseBucket = await createBaseline(project, ancestorCommit);
    // The first element is the head itself, it is sliced off before searching.
    await build
      .$query()
      .patch({ parentCommits: [HEAD_COMMIT, ancestorCommit] });

    const result = await getCIBase(args);
    expect(
      result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
    ).toBe(baseBucket.id);
    expect(result.baseBranch).toBe("main");
    expect(result.baseBranchResolvedFrom).toBe("project");
  });

  test("falls back to parent commits when the base commit has no bucket", async ({
    args,
    build,
    project,
  }) => {
    const baseCommit = "5555555555555555555555555555555555555555";
    const ancestorCommit = "6666666666666666666666666666666666666666";
    const baseBucket = await createBaseline(project, ancestorCommit);
    await build
      .$query()
      .patch({ baseCommit, parentCommits: [baseCommit, ancestorCommit] });

    const result = await getCIBase(args);
    expect(
      result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
    ).toBe(baseBucket.id);
  });

  test("uses parent commits when the base commit equals the head", async ({
    args,
    build,
    project,
  }) => {
    const ancestorCommit = "7777777777777777777777777777777777777777";
    const baseBucket = await createBaseline(project, ancestorCommit);
    await build.$query().patch({
      baseCommit: HEAD_COMMIT,
      parentCommits: [HEAD_COMMIT, ancestorCommit],
    });

    const result = await getCIBase(args);
    expect(
      result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
    ).toBe(baseBucket.id);
  });

  describe("approval of ancestor baselines", () => {
    const REFERENCE_COMMIT = "cccccccccccccccccccccccccccccccccccccccc";
    const CLOSER_COMMIT = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const FURTHER_COMMIT = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    test("trusts an unreviewed build on the reference commit", async ({
      args,
      build,
      project,
    }) => {
      const { bucket: referenceBucket } = await createUnreviewedBuild(
        project,
        REFERENCE_COMMIT,
      );
      await createBaseline(project, FURTHER_COMMIT);
      await build.$query().patch({
        baseCommit: REFERENCE_COMMIT,
        parentCommits: [REFERENCE_COMMIT, FURTHER_COMMIT],
      });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(referenceBucket.id);
    });

    test("ignores a rejected build on the reference commit", async ({
      args,
      build,
      project,
    }) => {
      const { build: referenceBuild } = await createUnreviewedBuild(
        project,
        REFERENCE_COMMIT,
      );
      await factory.BuildReview.create({
        buildId: referenceBuild.id,
        state: "rejected",
      });
      const approvedBucket = await createBaseline(project, FURTHER_COMMIT);
      await build.$query().patch({
        baseCommit: REFERENCE_COMMIT,
        parentCommits: [REFERENCE_COMMIT, FURTHER_COMMIT],
      });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(approvedBucket.id);
    });

    test("skips an unreviewed ancestor when the base branch is not auto-approved", async ({
      args,
      build,
      project,
    }) => {
      await createUnreviewedBuild(project, CLOSER_COMMIT);
      const approvedBucket = await createBaseline(project, FURTHER_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, CLOSER_COMMIT, FURTHER_COMMIT],
      });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(approvedBucket.id);
    });

    test("skips an unreviewed ancestor when the reference commit has no build", async ({
      args,
      build,
      project,
    }) => {
      await createUnreviewedBuild(project, CLOSER_COMMIT);
      const approvedBucket = await createBaseline(project, FURTHER_COMMIT);
      await build.$query().patch({
        baseCommit: REFERENCE_COMMIT,
        parentCommits: [REFERENCE_COMMIT, CLOSER_COMMIT, FURTHER_COMMIT],
      });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(approvedBucket.id);
    });

    test("uses an unreviewed ancestor when the base branch is auto-approved", async ({
      args,
      build,
      project,
    }) => {
      const { bucket: closerBucket } = await createUnreviewedBuild(
        project,
        CLOSER_COMMIT,
      );
      await createBaseline(project, FURTHER_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, CLOSER_COMMIT, FURTHER_COMMIT],
      });

      const result = await getCIBase({
        ...args,
        context: {
          checkIsAutoApproved: () => true,
          isAutoApprovedBranch: () => true,
        },
      });
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(closerBucket.id);
    });
  });

  describe("stacked pull requests", () => {
    const BELOW_COMMIT = "dddddddddddddddddddddddddddddddddddddddd";
    const MAIN_COMMIT = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
    const MERGE_COMMIT = "ffffffffffffffffffffffffffffffffffffffff";

    /**
     * Open a pull request from `feature-2` into `baseRef`, with the pull
     * request below it from `feature-1` into `main`.
     */
    async function createStack(input: {
      baseRef: string;
      below?: Partial<{ state: "open" | "closed"; headFromFork: boolean }>;
    }) {
      const repository = await factory.GithubRepository.create();
      await factory.PullRequest.create({
        githubRepositoryId: repository.id,
        number: 1,
        headRef: "feature-1",
        baseRef: "main",
        headFromFork: false,
        ...input.below,
      });
      return factory.PullRequest.create({
        githubRepositoryId: repository.id,
        number: 2,
        headRef: "feature-2",
        baseRef: input.baseRef,
        headFromFork: false,
      });
    }

    test("compares with the latest build of the pull request below, approved or not", async ({
      args,
      build,
      project,
    }) => {
      const pullRequest = await createStack({ baseRef: "feature-1" });
      const { bucket: belowBucket } = await createUnreviewedBuild(
        project,
        BELOW_COMMIT,
        { branch: "feature-1" },
      );
      await createBaseline(project, MAIN_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, BELOW_COMMIT, MAIN_COMMIT],
      });

      const result = await getCIBase({ ...args, pullRequest });
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(belowBucket.id);
      expect(result.baseBranch).toBe("feature-1");
      expect(result.baseBranchResolvedFrom).toBe("pull-request");
    });

    test("never compares with a rejected build of the pull request below", async ({
      args,
      build,
      project,
    }) => {
      const pullRequest = await createStack({ baseRef: "feature-1" });
      const { build: belowBuild } = await createUnreviewedBuild(
        project,
        BELOW_COMMIT,
        { branch: "feature-1" },
      );
      await factory.BuildReview.create({
        buildId: belowBuild.id,
        state: "rejected",
      });
      const mainBucket = await createBaseline(project, MAIN_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, BELOW_COMMIT, MAIN_COMMIT],
      });

      const result = await getCIBase({ ...args, pullRequest });
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(mainBucket.id);
    });

    test("finds the build below by its head commit when CI builds merge commits", async ({
      args,
      build,
      project,
    }) => {
      const pullRequest = await createStack({ baseRef: "feature-1" });
      const { bucket: belowBucket } = await createUnreviewedBuild(
        project,
        MERGE_COMMIT,
        { branch: "feature-1", prHeadCommit: BELOW_COMMIT },
      );
      await createBaseline(project, MAIN_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, BELOW_COMMIT, MAIN_COMMIT],
      });

      const result = await getCIBase({ ...args, pullRequest });
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(belowBucket.id);
    });

    test("requires an approved baseline from any other branch", async ({
      args,
      build,
      project,
    }) => {
      const pullRequest = await createStack({ baseRef: "feature-1" });
      await createUnreviewedBuild(project, BELOW_COMMIT, {
        branch: "feature-3",
      });
      const mainBucket = await createBaseline(project, MAIN_COMMIT);
      await build.$query().patch({
        parentCommits: [HEAD_COMMIT, BELOW_COMMIT, MAIN_COMMIT],
      });

      const result = await getCIBase({ ...args, pullRequest });
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(mainBucket.id);
    });

    test.for([
      ["no pull request comes from the base branch", { baseRef: "develop" }],
      [
        "the pull request below is closed",
        { baseRef: "feature-1", below: { state: "closed" as const } },
      ],
      [
        "the pull request below comes from a fork",
        { baseRef: "feature-1", below: { headFromFork: true } },
      ],
    ] as const)(
      "requires an approved baseline when %s",
      async ([, input], { args, build, project }) => {
        const pullRequest = await createStack(input);
        await createUnreviewedBuild(project, BELOW_COMMIT, {
          branch: "feature-1",
        });
        const mainBucket = await createBaseline(project, MAIN_COMMIT);
        await build.$query().patch({
          parentCommits: [HEAD_COMMIT, BELOW_COMMIT, MAIN_COMMIT],
        });

        const result = await getCIBase({ ...args, pullRequest });
        expect(
          result.baseBucket &&
            "id" in result.baseBucket &&
            result.baseBucket.id,
        ).toBe(mainBucket.id);
      },
    );
  });

  describe("same commit and branch fallback", () => {
    test("compares with a previous orphan build on the same commit and branch", async ({
      args,
      project,
    }) => {
      const { bucket } = await createSameCommitBuild(project);

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(bucket.id);
      expect(result.baseBranch).toBe("main");
      expect(result.baseBranchResolvedFrom).toBe("project");
    });

    test("uses the latest build when several exist on the same commit and branch", async ({
      args,
      project,
    }) => {
      await createSameCommitBuild(project);
      const { bucket: latestBucket } = await createSameCommitBuild(project);

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(latestBucket.id);
    });

    test("ignores builds on the same commit but another branch", async ({
      args,
      project,
    }) => {
      await createSameCommitBuild(project, { branch: "other" });

      const result = await getCIBase(args);
      expect(result.baseBucket).toBeNull();
    });

    test("ignores builds on the same branch but another commit", async ({
      args,
      project,
    }) => {
      await createSameCommitBuild(project, {
        commit: "8888888888888888888888888888888888888888",
      });

      const result = await getCIBase(args);
      expect(result.baseBucket).toBeNull();
    });

    test("ignores non-approved check builds on the same commit and branch", async ({
      args,
      project,
    }) => {
      await createSameCommitBuild(project, { type: "check" });

      const result = await getCIBase(args);
      expect(result.baseBucket).toBeNull();
    });

    test("uses an approved check build on the same commit and branch", async ({
      args,
      project,
    }) => {
      const { bucket, build: checkBuild } = await createSameCommitBuild(
        project,
        { type: "check" },
      );
      await factory.BuildReview.create({
        buildId: checkBuild.id,
        state: "approved",
      });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(bucket.id);
    });

    test("ignores rejected builds on the same commit and branch", async ({
      args,
      project,
    }) => {
      const { build: orphanBuild } = await createSameCommitBuild(project);
      await factory.BuildReview.create({
        buildId: orphanBuild.id,
        state: "rejected",
      });

      const result = await getCIBase(args);
      expect(result.baseBucket).toBeNull();
    });

    test("prefers the regular baseline over the same-commit fallback", async ({
      args,
      build,
      project,
    }) => {
      const ancestorCommit = "9999999999999999999999999999999999999999";
      const ancestorBucket = await createBaseline(project, ancestorCommit);
      await createSameCommitBuild(project);
      await build
        .$query()
        .patch({ parentCommits: [HEAD_COMMIT, ancestorCommit] });

      const result = await getCIBase(args);
      expect(
        result.baseBucket && "id" in result.baseBucket && result.baseBucket.id,
      ).toBe(ancestorBucket.id);
    });
  });
});
