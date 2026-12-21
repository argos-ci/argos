import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { knex } from "@/database";
import { User } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const TestUsageQuery = `
  query TestUsage($from: Date!, $to: Date!) {
    staffTestUsage(from: $from, to: $to) {
      account { slug }
      testResultCount
      testDurationMs
      frameworks { framework testResultCount testDurationMs }
    }
  }
`;

async function createViewer(input: { staff: boolean }) {
  const account = await factory.UserAccount.create();
  invariant(account.userId, "A user account has no user");
  const user = await User.query().patchAndFetchById(account.userId, {
    staff: input.staff,
  });
  return { user, account };
}

async function queryTestUsage(
  viewer: Awaited<ReturnType<typeof createViewer>>,
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    viewer,
  );
  return request(app)
    .post("/graphql")
    .send({
      query: TestUsageQuery,
      variables: { from: "2026-12-01", to: "2027-01-01" },
    });
}

async function addUsage(
  projectId: string,
  date: string,
  framework: string,
  testResultCount: number,
) {
  await knex("test_result_daily_usage").insert({
    projectId,
    date,
    framework,
    testResultCount,
    testDurationMs: testResultCount * 1000,
  });
}

describe("GraphQL staffTestUsage", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("refuses a viewer who is not staff", async () => {
    const res = await queryTestUsage(await createViewer({ staff: false }));

    expect(res.body.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
  });

  it("adds up the test results of each account's projects over the days asked", async () => {
    const team = await factory.TeamAccount.create({ slug: "team" });
    const [web, api] = await factory.Project.createMany(2, {
      accountId: team.id,
    });
    invariant(web && api, "Projects were not created");
    await addUsage(web.id, "2026-12-01", "playwright", 10);
    await addUsage(web.id, "2026-12-31", "vitest", 200);
    await addUsage(api.id, "2026-12-15", "vitest", 300);
    // Outside the days asked.
    await addUsage(api.id, "2026-11-30", "vitest", 4000);
    await addUsage(api.id, "2027-01-01", "vitest", 5000);

    const user = await factory.UserAccount.create({ slug: "user" });
    const solo = await factory.Project.create({ accountId: user.id });
    await addUsage(solo.id, "2026-12-10", "playwright", 1000);

    const res = await queryTestUsage(await createViewer({ staff: true }));

    expectNoGraphQLError(res);
    expect(res.body.data.staffTestUsage).toEqual([
      {
        account: { slug: "user" },
        testResultCount: 1000,
        testDurationMs: 1_000_000,
        frameworks: [
          {
            framework: "playwright",
            testResultCount: 1000,
            testDurationMs: 1_000_000,
          },
        ],
      },
      {
        account: { slug: "team" },
        testResultCount: 510,
        testDurationMs: 510_000,
        frameworks: [
          {
            framework: "vitest",
            testResultCount: 500,
            testDurationMs: 500_000,
          },
          {
            framework: "playwright",
            testResultCount: 10,
            testDurationMs: 10_000,
          },
        ],
      },
    ]);
  });
});
