import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { expect, it } from "vitest";

import { Commit } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

it("shows a member's avatar for their commits, and only theirs", async () => {
  await setupDatabase();
  const teamAccount = await factory.TeamAccount.create();
  invariant(teamAccount.teamId, "Team account without team");
  const project = await factory.Project.create({ accountId: teamAccount.id });

  const member = await factory.UserAccount.create({ name: "Zed" });
  invariant(member.userId, "User account without user");
  await factory.TeamUser.create({
    teamId: teamAccount.teamId,
    userId: member.userId,
  });
  await factory.UserEmail.create({
    userId: member.userId,
    email: "zed@acme.com",
  });
  const outsider = await factory.UserAccount.create({ name: "Olga" });
  invariant(outsider.userId, "User account without user");
  await factory.UserEmail.create({
    userId: outsider.userId,
    email: "olga@acme.com",
  });

  for (const authorEmail of ["zed@acme.com", "olga@acme.com", "Zed@Acme.com"]) {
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
      title: "Fix the header",
      authorName: "Jane Doe",
      authorEmail,
      source: "cli",
      jobStatus: "complete",
    });
  }

  const { user } = await member.$fetchGraph("user");
  invariant(user, "User account without user");
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user, account: member },
  );
  const result = await request(app)
    .post("/graphql")
    .send({
      query: `{
        project(accountSlug: "${teamAccount.slug}", projectName: "${project.name}") {
          builds(first: 10) {
            edges {
              number
              headCommit { authorAvatar { url(size: 64) initial } }
            }
          }
        }
      }`,
    });
  expectNoGraphQLError(result);

  const avatars = Object.fromEntries(
    result.body.data.project.builds.edges.map(
      (build: { number: number; headCommit: { authorAvatar: unknown } }) => [
        build.number,
        build.headCommit.authorAvatar,
      ],
    ),
  );
  const memberAvatar = {
    url: expect.stringMatching(/^https:\/\/github\.com\/login-\d+\.png/),
    initial: "Z",
  };
  expect(avatars).toEqual({
    1: memberAvatar,
    // Someone outside the team: the initial of the commit's author name.
    2: { url: null, initial: "J" },
    3: memberAvatar,
  });
});
