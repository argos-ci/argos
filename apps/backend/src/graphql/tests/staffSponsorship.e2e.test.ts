import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import type { Account, Plan } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { createApolloServerApp } from "./util";

const SetStaffTeamSponsorshipMutation = `
  mutation SetStaffTeamSponsorship($teamAccountId: ID!, $sponsored: Boolean!) {
    setStaffTeamSponsorship(
      input: { teamAccountId: $teamAccountId, sponsored: $sponsored }
    ) {
      id
      subscriptionStatus
      staff {
        sponsored
      }
    }
  }
`;

async function send(
  viewer: { staff: boolean },
  variables: { teamAccountId: string; sponsored: boolean },
) {
  const userAccount = await factory.UserAccount.create();
  const { user } = await userAccount.$fetchGraph("user");
  invariant(user, "user not fetched");
  await user.$query().patchAndFetch({ staff: viewer.staff });
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    { user, account: userAccount },
  );
  return request(app)
    .post("/graphql")
    .send({ query: SetStaffTeamSponsorshipMutation, variables });
}

async function getForcedPlanId(teamAccount: Account) {
  const account = await teamAccount.$query();
  return account.forcedPlanId;
}

// A trial without a payment method is canceled in Stripe before the plan is
// granted, which these tests have no account for.
describe("GraphQL setStaffTeamSponsorship", () => {
  let sponsorPlan: Plan;

  beforeEach(async () => {
    await setupDatabase();
    sponsorPlan = await factory.Plan.create({
      name: "sponsor",
      usageBased: false,
    });
  });

  it("is refused to non-staff", async () => {
    const teamAccount = await factory.TeamAccount.create();

    const res = await send(
      { staff: false },
      { teamAccountId: teamAccount.id, sponsored: true },
    );

    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
    expect(await getForcedPlanId(teamAccount)).toBeNull();
  });

  it("grants the sponsor plan, then takes it back", async () => {
    const teamAccount = await factory.TeamAccount.create();

    const granted = await send(
      { staff: true },
      { teamAccountId: teamAccount.id, sponsored: true },
    );
    expect(granted.body.errors).toBeUndefined();
    expect(granted.body.data.setStaffTeamSponsorship).toMatchObject({
      subscriptionStatus: "active",
      staff: { sponsored: true },
    });
    expect(await getForcedPlanId(teamAccount)).toBe(sponsorPlan.id);

    const revoked = await send(
      { staff: true },
      { teamAccountId: teamAccount.id, sponsored: false },
    );
    expect(revoked.body.errors).toBeUndefined();
    expect(revoked.body.data.setStaffTeamSponsorship).toMatchObject({
      subscriptionStatus: "canceled",
      staff: { sponsored: false },
    });
    expect(await getForcedPlanId(teamAccount)).toBeNull();
  });

  it.each([
    { status: "active", paymentMethodFilled: true, trialEndDate: null },
    { status: "past_due", paymentMethodFilled: true, trialEndDate: null },
    {
      status: "trialing",
      paymentMethodFilled: true,
      trialEndDate: addDays(new Date(), 5).toISOString(),
    },
  ] as const)(
    "is refused for a team that pays or will ($status)",
    async (subscription) => {
      const teamAccount = await factory.TeamAccount.create();
      await factory.Subscription.create({
        accountId: teamAccount.id,
        ...subscription,
      });

      const res = await send(
        { staff: true },
        { teamAccountId: teamAccount.id, sponsored: true },
      );

      expect(res.body.errors[0].extensions.code).toBe("BAD_USER_INPUT");
      expect(await getForcedPlanId(teamAccount)).toBeNull();
    },
  );

  it("leaves another granted plan alone", async () => {
    const otherPlan = await factory.Plan.create({ name: "enterprise-trial" });
    const teamAccount = await factory.TeamAccount.create({
      forcedPlanId: otherPlan.id,
    });

    for (const sponsored of [true, false]) {
      const res = await send(
        { staff: true },
        { teamAccountId: teamAccount.id, sponsored },
      );
      expect(res.body.errors[0].extensions.code).toBe("BAD_USER_INPUT");
      expect(await getForcedPlanId(teamAccount)).toBe(otherPlan.id);
    }
  });
});
