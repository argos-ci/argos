import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import type { Account, Plan } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { createApolloServerApp } from "./util";

const SetStaffTeamForcedPlanMutation = `
  mutation SetStaffTeamForcedPlan($teamAccountId: ID!, $planId: ID) {
    setStaffTeamForcedPlan(
      input: { teamAccountId: $teamAccountId, planId: $planId }
    ) {
      id
      subscriptionStatus
      hasForcedPlan
    }
  }
`;

async function send(
  viewer: { staff: boolean },
  variables: { teamAccountId: string; planId: string | null },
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
    .send({ query: SetStaffTeamForcedPlanMutation, variables });
}

async function getForcedPlanId(teamAccount: Account) {
  const account = await teamAccount.$query();
  return account.forcedPlanId;
}

// A trial without a payment method is canceled in Stripe before the plan is
// forced, which these tests have no account for.
describe("GraphQL setStaffTeamForcedPlan", () => {
  let plan: Plan;

  beforeEach(async () => {
    await setupDatabase();
    plan = await factory.Plan.create({ name: "pro open source" });
  });

  it("is refused to non-staff", async () => {
    const teamAccount = await factory.TeamAccount.create();

    const res = await send(
      { staff: false },
      { teamAccountId: teamAccount.id, planId: plan.id },
    );

    expect(res.body.errors[0].extensions.code).toBe("FORBIDDEN");
    expect(await getForcedPlanId(teamAccount)).toBeNull();
  });

  it("forces a plan, changes it, then removes it", async () => {
    // Shares its name with the first: the id is what tells them apart.
    const otherPlan = await factory.Plan.create({ name: plan.name });
    const teamAccount = await factory.TeamAccount.create();

    for (const planId of [plan.id, otherPlan.id]) {
      const forced = await send(
        { staff: true },
        { teamAccountId: teamAccount.id, planId },
      );
      expect(forced.body.errors).toBeUndefined();
      expect(forced.body.data.setStaffTeamForcedPlan).toMatchObject({
        subscriptionStatus: "active",
        hasForcedPlan: true,
      });
      expect(await getForcedPlanId(teamAccount)).toBe(planId);
    }

    const removed = await send(
      { staff: true },
      { teamAccountId: teamAccount.id, planId: null },
    );
    expect(removed.body.errors).toBeUndefined();
    expect(removed.body.data.setStaffTeamForcedPlan).toMatchObject({
      subscriptionStatus: "canceled",
      hasForcedPlan: false,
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
        { teamAccountId: teamAccount.id, planId: plan.id },
      );

      expect(res.body.errors[0].extensions.code).toBe("BAD_USER_INPUT");
      expect(await getForcedPlanId(teamAccount)).toBeNull();
    },
  );

  it.each(["999999", "not-an-id"])(
    "leaves the team alone when the plan does not exist (%s)",
    async (planId) => {
      const teamAccount = await factory.TeamAccount.create({
        forcedPlanId: plan.id,
      });

      const res = await send(
        { staff: true },
        { teamAccountId: teamAccount.id, planId },
      );

      expect(res.body.errors[0].extensions.code).toBe("NOT_FOUND");
      expect(await getForcedPlanId(teamAccount)).toBe(plan.id);
    },
  );
});
