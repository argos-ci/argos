import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { createApolloServerApp } from "./util";

const TestAutomationMutation = `
  mutation TestAutomation($input: TestAutomationRuleInput!) {
    testAutomation(input: $input)
  }
`;

async function createApp(userLevel: "owner" | "contributor") {
  const userAccount = await factory.UserAccount.create();
  const { user } = await userAccount.$fetchGraph("user");
  invariant(user, "A user account has no user");
  const teamAccount = await factory.TeamAccount.create();
  invariant(teamAccount.teamId, "A team account has no team");
  await factory.TeamUser.create({
    teamId: teamAccount.teamId,
    userId: user.id,
    userLevel,
  });
  const project = await factory.Project.create({ accountId: teamAccount.id });
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user, account: userAccount },
  );
  return { app, project, userAccount };
}

function sendTest(
  app: Awaited<ReturnType<typeof createApp>>["app"],
  input: object,
) {
  return request(app)
    .post("/graphql")
    .send({ query: TestAutomationMutation, variables: { input } })
    .expect(200);
}

describe("testAutomation", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("answers not found for a malformed project id", async () => {
    const { app, userAccount } = await createApp("owner");

    const res = await sendTest(app, {
      projectId: "not-an-id",
      event: "build.completed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    });

    expect(res.body.errors[0].extensions.code).toBe("NOT_FOUND");
  });

  it("refuses someone who doesn't administer the project", async () => {
    const { app, project, userAccount } = await createApp("contributor");

    const res = await sendTest(app, {
      projectId: project.id,
      event: "build.completed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    });

    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
  });

  it("says what to do when the project has nothing to send about", async () => {
    const { app, project, userAccount } = await createApp("owner");

    const res = await sendTest(app, {
      projectId: project.id,
      event: "build.completed",
      actions: [{ type: "sendEmail", payload: { userIds: [userAccount.id] } }],
    });

    expect(res.body.errors[0]).toMatchObject({
      message:
        "This project has no build yet. Test this automation once CI uploads one.",
      extensions: { code: "BAD_USER_INPUT" },
    });
  });
});
