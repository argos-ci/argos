import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, describe, expect } from "vitest";

import { TestCase, type Account, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { createIngestedTestRun } from "@/test-report/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const TEST_CASE_QUERY = `
  query TestCase($accountSlug: String!, $projectName: String!, $id: ID!) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      id
      testCase(id: $id) {
        id
      }
    }
  }
`;

const test = base.extend<{ account: Account; project: Project }>({
  account: async ({}, use) => {
    await setupDatabase();
    const account = await factory.UserAccount.create();
    await account.$fetchGraph("user");
    await use(account);
  },
  project: async ({ account }, use) => {
    await use(await factory.Project.create({ accountId: account.id }));
  },
});

async function queryTestCase(account: Account, project: Project, id: string) {
  const { user } = account;
  invariant(user, "The account of a user has no user");
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user, account },
  );
  const res = await request(app)
    .post("/graphql")
    .send({
      query: TEST_CASE_QUERY,
      variables: {
        accountSlug: account.slug,
        projectName: project.name,
        id,
      },
    });
  expectNoGraphQLError(res);
  return res.body.data.project.testCase;
}

async function createTestCase(project: Project) {
  await createIngestedTestRun({
    projectId: project.id,
    tests: [
      {
        name: "signs in",
        filePath: "login.spec.ts",
        status: "passed",
        duration: 10,
      },
    ],
  });
  return TestCase.query()
    .findOne({ projectId: project.id, kind: "test" })
    .throwIfNotFound();
}

describe("GraphQL Project.testCase", () => {
  test("returns the tests of the project only", async ({
    account,
    project,
  }) => {
    const own = await createTestCase(project);
    const other = await createTestCase(await factory.Project.create());
    await expect(queryTestCase(account, project, own.id)).resolves.toEqual({
      id: own.id,
    });
    await expect(queryTestCase(account, project, other.id)).resolves.toBeNull();
  });

  test("finds nothing for a malformed id", async ({ account, project }) => {
    await expect(queryTestCase(account, project, "nope")).resolves.toBeNull();
  });
});
