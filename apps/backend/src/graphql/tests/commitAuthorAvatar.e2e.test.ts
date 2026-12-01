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

  const memberUser = await factory.User.create();
  const member = await factory.UserAccount.create({
    userId: memberUser.id,
    name: "Zed",
  });
  await factory.TeamUser.create({
    teamId: teamAccount.teamId,
    userId: memberUser.id,
  });
  await factory.UserEmail.create({
    userId: memberUser.id,
    email: "zed@acme.com",
  });
  const outsiderUser = await factory.User.create();
  const outsider = await factory.UserAccount.create({
    userId: outsiderUser.id,
    name: "Olga",
  });
  await factory.UserEmail.create({
    userId: outsiderUser.id,
    email: "olga@acme.com",
  });
  const { githubAccount: memberGithub } =
    await member.$fetchGraph("githubAccount");
  const { githubAccount: outsiderGithub } =
    await outsider.$fetchGraph("githubAccount");
  invariant(memberGithub && outsiderGithub, "GitHub accounts not created");

  const authorEmails = [
    "zed@acme.com",
    "olga@acme.com",
    "Zed@Acme.com",
    `${memberGithub.githubId}+${memberGithub.login}@users.noreply.github.com`,
    `${memberGithub.login}@users.noreply.github.com`,
    `${outsiderGithub.githubId}+${outsiderGithub.login}@users.noreply.github.com`,
  ];
  for (const authorEmail of authorEmails) {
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

  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user: memberUser, account: member },
  );
  const result = await request(app)
    .post("/graphql")
    .send({
      query: `{
        project(accountSlug: "${teamAccount.slug}", projectName: "${project.name}") {
          builds(first: 10) {
            edges {
              number
              commitDetails { authorAvatar { url(size: 64) initial } }
            }
          }
        }
      }`,
    });
  expectNoGraphQLError(result);

  const avatars = Object.fromEntries(
    result.body.data.project.builds.edges.map(
      (build: { number: number; commitDetails: { authorAvatar: unknown } }) => [
        build.number,
        build.commitDetails.authorAvatar,
      ],
    ),
  );
  const memberAvatar = {
    url: `https://github.com/${memberGithub.login}.png?size=64`,
    initial: "Z",
  };
  // Someone outside the team: the initial of the commit's author name.
  const initialAvatar = { url: null, initial: "J" };
  expect(avatars).toEqual({
    1: memberAvatar,
    2: initialAvatar,
    3: memberAvatar,
    4: memberAvatar,
    5: memberAvatar,
    6: initialAvatar,
  });
});
