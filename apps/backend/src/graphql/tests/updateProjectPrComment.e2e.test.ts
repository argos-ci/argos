import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { listAuditLog } from "@/audit-log/list";
import { AuditTrail } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const UpdateProjectPrCommentMutation = `
  mutation UpdateProjectPrComment($input: UpdateProjectPrCommentInput!) {
    updateProjectPrComment(input: $input) {
      id
      prCommentEnabled
    }
  }
`;

async function setupTeamProject() {
  const [userAccount, teamAccount] = await Promise.all([
    factory.UserAccount.create(),
    factory.TeamAccount.create(),
  ]);
  await userAccount.$fetchGraph("user");
  invariant(userAccount.user, "user not fetched");
  invariant(teamAccount.teamId, "team account has no team");
  const [project] = await Promise.all([
    factory.Project.create({
      accountId: teamAccount.id,
      name: "web",
      prCommentEnabled: true,
    }),
    factory.TeamUser.create({
      teamId: teamAccount.teamId,
      userId: userAccount.user.id,
      userLevel: "owner",
    }),
  ]);
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user: userAccount.user, account: userAccount },
  );
  const setEnabled = async (enabled: boolean) => {
    const res = await request(app)
      .post("/graphql")
      .send({
        query: UpdateProjectPrCommentMutation,
        variables: { input: { projectId: project.id, enabled } },
      });
    expectNoGraphQLError(res);
    return res;
  };
  return { teamAccount, project, setEnabled };
}

describe("GraphQL updateProjectPrComment", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("records turning pull request comments off", async () => {
    const { teamAccount, project, setEnabled } = await setupTeamProject();

    const res = await setEnabled(false);
    expect(res.body.data.updateProjectPrComment.prCommentEnabled).toBe(false);

    const trails = await AuditTrail.query().where("accountId", teamAccount.id);
    expect(trails).toMatchObject([
      {
        action: "project.updated",
        projectId: project.id,
        authType: "session",
        data: {
          changes: [{ field: "prCommentEnabled", from: true, to: false }],
        },
      },
    ]);
    const { entries } = await listAuditLog({
      accountId: teamAccount.id,
      filters: {},
      offset: 0,
      limit: 10,
    });
    expect(entries[0]?.summary).toBe(
      "changed pull request comments from on to off of the project web",
    );
  });

  it("records nothing when the setting does not change", async () => {
    const { teamAccount, setEnabled } = await setupTeamProject();

    await setEnabled(true);

    const trails = await AuditTrail.query().where("accountId", teamAccount.id);
    expect(trails).toEqual([]);
  });
});
