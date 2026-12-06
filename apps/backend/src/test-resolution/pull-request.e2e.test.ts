import { pMemoizeClear } from "p-memoize";
import { test as base, describe, expect } from "vitest";

import {
  AuditTrail,
  TestNotificationSubscription,
  TestResolution,
  type GithubRepository,
  type Project,
  type Test,
  type User,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { getArgosBotUserId } from "@/util/argos-bot";
import { formatTestId } from "@/util/test-id";

import { resolveTestsFromGithubPullRequest } from "./pull-request";

const MERGE_COMMIT = "c".repeat(40);
const PR_URL = "https://github.com/acme/web/pull/12";
const AUTHOR_GITHUB_ID = 4242;

const test = base.extend<{
  repository: GithubRepository;
  project: Project;
  test: Test;
  author: User;
}>({
  repository: async ({}, use) => {
    await setupDatabase();
    pMemoizeClear(getArgosBotUserId);
    // Writes the audit trail of a resolution no Argos user made.
    await factory.User.create({
      email: "argos-bot@no-reply.argos-ci.com",
      type: "bot",
    });
    await use(await factory.GithubRepository.create());
  },
  project: async ({ repository }, use) => {
    await use(
      await factory.Project.create({
        name: "web",
        githubRepositoryId: repository.id,
      }),
    );
  },
  test: async ({ project }, use) => {
    await use(await factory.Test.create({ projectId: project.id }));
  },
  author: async ({}, use) => {
    const githubAccount = await factory.GithubAccount.create({
      githubId: AUTHOR_GITHUB_ID,
    });
    const user = await factory.User.create();
    await factory.UserAccount.create({
      userId: user.id,
      githubAccountId: githubAccount.id,
    });
    await use(user);
  },
});

function mergedPullRequest(body: string) {
  return {
    number: 12,
    html_url: PR_URL,
    body,
    merge_commit_sha: MERGE_COMMIT,
    user: { id: AUTHOR_GITHUB_ID },
  };
}

describe("resolveTestsFromGithubPullRequest", () => {
  test("resolves a test in the merge commit, by the author", async ({
    repository,
    test,
    author,
  }) => {
    const testId = formatTestId({ projectName: "web", testId: test.id });

    await resolveTestsFromGithubPullRequest({
      repository,
      pullRequest: mergedPullRequest(`Stop the clock.\n\nFixes ${testId}`),
    });

    const resolution = await TestResolution.query().findOne({
      testId: test.id,
    });
    expect(resolution).toMatchObject({
      status: "resolved",
      commit: MERGE_COMMIT,
      pullRequestNumber: 12,
      pullRequestUrl: PR_URL,
      resolvedById: author.id,
    });
    // The activity says which pull request resolved it.
    const trail = await AuditTrail.query().findOne({ testId: test.id });
    expect(trail).toMatchObject({
      action: "test.resolved",
      userId: author.id,
      commit: MERGE_COMMIT,
      pullRequestNumber: 12,
      pullRequestUrl: PR_URL,
    });
    // The author hears about a regression.
    const subscription = await TestNotificationSubscription.query().findOne({
      testId: test.id,
      userId: author.id,
    });
    expect(subscription?.isSubscribed()).toBe(true);
  });

  test("finds the test among projects of other teams sharing its name and repository", async ({
    repository,
    test,
  }) => {
    await factory.Project.create({
      name: "web",
      githubRepositoryId: repository.id,
    });
    const testId = formatTestId({ projectName: "web", testId: test.id });

    await resolveTestsFromGithubPullRequest({
      repository,
      pullRequest: mergedPullRequest(`Fixes ${testId}`),
    });

    const resolution = await TestResolution.query().findOne({
      testId: test.id,
    });
    expect(resolution?.status).toBe("resolved");
  });

  test("leaves the tests of projects the repository is not linked to", async ({
    repository,
  }) => {
    const other = await factory.Project.create({ name: "api" });
    const otherTest = await factory.Test.create({ projectId: other.id });
    const testId = formatTestId({ projectName: "api", testId: otherTest.id });

    await resolveTestsFromGithubPullRequest({
      repository,
      pullRequest: mergedPullRequest(`Fixes ${testId}`),
    });

    await expect(TestResolution.query().resultSize()).resolves.toBe(0);
  });

  test("resolves without an author when they have no Argos account", async ({
    repository,
    test,
  }) => {
    const testId = formatTestId({ projectName: "web", testId: test.id });

    await resolveTestsFromGithubPullRequest({
      repository,
      pullRequest: { ...mergedPullRequest(`Fixes ${testId}`), user: null },
    });

    const resolution = await TestResolution.query().findOne({
      testId: test.id,
    });
    expect(resolution).toMatchObject({
      status: "resolved",
      resolvedById: null,
    });
  });
});
