import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { expect, it } from "vitest";

import { Commit } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

it("finds the pull request a merge commit names, in its repository only", async () => {
  await setupDatabase();
  const user = await factory.User.create();
  const account = await factory.UserAccount.create({ userId: user.id });
  const project = await factory.Project.create({ accountId: account.id });
  invariant(project.githubRepositoryId, "Project without GitHub repository");
  await factory.PullRequest.create({
    githubRepositoryId: project.githubRepositoryId,
    number: 12,
    headRef: "fix/header",
    title: "Fix the header",
  });
  // Same number and branch, in another repository.
  await factory.PullRequest.create({
    number: 13,
    headRef: "fix/footer",
    title: "Someone else's fix",
  });

  const titles = [
    "Merge pull request #12 from acme/fix/header",
    "Merge pull request #12 from acme/another-branch",
    "Merge pull request #13 from acme/fix/footer",
    "Fix the header (#12)",
  ];
  for (const title of titles) {
    const bucket = await factory.ScreenshotBucket.create({
      projectId: project.id,
    });
    await factory.Build.create({
      projectId: project.id,
      compareScreenshotBucketId: bucket.id,
    });
    await Commit.query().insert({
      projectId: project.id,
      sha: bucket.commit,
      title,
      source: "cli",
      jobStatus: "complete",
    });
  }

  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user, account },
  );
  const result = await request(app)
    .post("/graphql")
    .send({
      query: `{
        project(accountSlug: "${account.slug}", projectName: "${project.name}") {
          builds(first: 10) {
            edges {
              commitDetails { title mergedPullRequest { number title } }
            }
          }
        }
      }`,
    });
  expectNoGraphQLError(result);

  const pullRequests = Object.fromEntries(
    result.body.data.project.builds.edges.map(
      (build: {
        commitDetails: { title: string; mergedPullRequest: unknown };
      }) => [build.commitDetails.title, build.commitDetails.mergedPullRequest],
    ),
  );
  expect(pullRequests).toEqual({
    "Merge pull request #12 from acme/fix/header": {
      number: 12,
      title: "Fix the header",
    },
    "Merge pull request #12 from acme/another-branch": null,
    "Merge pull request #13 from acme/fix/footer": null,
    "Fix the header (#12)": null,
  });
});
