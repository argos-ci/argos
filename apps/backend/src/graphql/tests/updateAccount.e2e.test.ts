import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { listAuditLog } from "@/audit-log/list";
import { Account, AuditTrail, type TeamUser } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { createApolloServerApp } from "./util";

const UpdateAccountMutation = `
  mutation UpdateAccount($input: UpdateAccountInput!) {
    updateAccount(input: $input) {
      id
      name
      meteredSpendLimitByPeriod
    }
  }
`;

async function updateTeamAs(
  userLevel: TeamUser["userLevel"],
  input: Record<string, unknown>,
  options?: { currency: "usd" | "eur" },
) {
  const [userAccount, teamAccount] = await Promise.all([
    factory.UserAccount.create(),
    factory.TeamAccount.create({ name: "Acme" }),
  ]);
  if (options) {
    const subscriber = await factory.User.create();
    await factory.Subscription.create({
      accountId: teamAccount.id,
      subscriberId: subscriber.id,
      provider: "stripe",
      stripeSubscriptionId: "sub_audit_log",
      status: "active",
      currency: options.currency,
    });
  }
  await userAccount.$fetchGraph("user");
  invariant(userAccount.user, "user not fetched");
  invariant(teamAccount.teamId, "team account has no team");
  await factory.TeamUser.create({
    teamId: teamAccount.teamId,
    userId: userAccount.user.id,
    userLevel,
  });
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user: userAccount.user, account: userAccount },
  );
  const res = await request(app)
    .post("/graphql")
    .send({
      query: UpdateAccountMutation,
      variables: { input: { id: teamAccount.id, ...input } },
    });
  const updated = await Account.query()
    .findById(teamAccount.id)
    .throwIfNotFound();
  return { res, updated };
}

describe("GraphQL updateAccount", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it.each(["owner", "billing"] as const)(
    "lets a %s set the spend limit",
    async (userLevel) => {
      const { res, updated } = await updateTeamAs(userLevel, {
        meteredSpendLimitByPeriod: 100,
        blockWhenSpendLimitIsReached: true,
      });
      expect(res.body.errors).toBeUndefined();
      expect(updated.meteredSpendLimitByPeriod).toBe(100);
      expect(updated.blockWhenSpendLimitIsReached).toBe(true);
    },
  );

  it.each([
    { userLevel: "member", input: { meteredSpendLimitByPeriod: 100 } },
    { userLevel: "billing", input: { name: "Renamed" } },
    // The spend limit does not carry the settings beside it through.
    {
      userLevel: "billing",
      input: { meteredSpendLimitByPeriod: 100, name: "Renamed" },
    },
    { userLevel: "billing", input: {} },
  ] as const)(
    "refuses a $userLevel updating $input",
    async ({ userLevel, input }) => {
      const { res, updated } = await updateTeamAs(userLevel, input);
      expect(res.body.errors?.[0]?.extensions.code).toBe("FORBIDDEN");
      expect(updated.name).toBe("Acme");
      expect(updated.meteredSpendLimitByPeriod).toBeNull();
    },
  );

  it("records a spend limit change as a billing action, in its currency", async () => {
    const { res, updated } = await updateTeamAs(
      "billing",
      { meteredSpendLimitByPeriod: 100, blockWhenSpendLimitIsReached: true },
      { currency: "eur" },
    );
    expect(res.body.errors).toBeUndefined();

    const trails = await AuditTrail.query().where("accountId", updated.id);
    expect(trails).toMatchObject([
      {
        action: "spend_limit.updated",
        authType: "session",
        data: {
          currency: "eur",
          from: { amount: null, pauseBuilds: false },
          to: { amount: 100, pauseBuilds: true },
        },
      },
    ]);
    const { entries } = await listAuditLog({
      accountId: updated.id,
      filters: {},
      offset: 0,
      limit: 10,
    });
    expect(entries[0]?.summary).toBe(
      "set a spend limit of €100 and turned on pausing builds at the spend limit",
    );
  });

  it("records a rename apart from the spend limit", async () => {
    const { res, updated } = await updateTeamAs("owner", { name: "Acme Inc" });
    expect(res.body.errors).toBeUndefined();

    const trails = await AuditTrail.query().where("accountId", updated.id);
    expect(trails).toMatchObject([
      { action: "team.renamed", data: { from: "Acme", to: "Acme Inc" } },
    ]);
  });
});
