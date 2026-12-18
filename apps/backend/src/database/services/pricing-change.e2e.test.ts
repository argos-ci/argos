import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect, vi } from "vitest";

import { Account, TeamOutreach, type Subscription } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { sendEmailTemplate } from "@/email/send-email-template";

import {
  getPricingChangeAudience,
  sendPricingChangeEmail,
} from "./pricing-change";

vi.mock("@/email/send-email-template", () => ({
  sendEmailTemplate: vi.fn(),
}));

const INCLUDED_SCREENSHOTS = 1000;

/**
 * Subscribed on the 12th: at the change, Dec 18, the last closed period runs
 * from Nov 12 to Dec 12.
 */
const START_DATE = "2026-06-12T00:00:00.000Z";
const IN_LAST_PERIOD = "2026-11-20T00:00:00.000Z";

type TeamInput = {
  planName?: string;
  provider?: "stripe" | "github";
  usageBased?: boolean;
  additionalScreenshotPrice?: number | null;
  currency?: "usd" | "eur";
  createdAt?: string;
};

const test = base.extend<{
  createTeam: (input?: TeamInput) => Promise<{ slug: string; teamId: string }>;
}>({
  createTeam: async ({}, use) => {
    await setupDatabase();
    vi.mocked(sendEmailTemplate).mockClear();
    await use(async (input = {}) => {
      const provider = input.provider ?? "stripe";
      const plan = await factory.Plan.create({
        name: input.planName ?? "pro",
        usageBased: input.usageBased ?? provider === "stripe",
        interval: "month",
        includedScreenshots: INCLUDED_SCREENSHOTS,
      });
      const account = await factory.TeamAccount.create();
      invariant(account.teamId, "A team account has a team");
      const owner = await factory.User.create();
      const member = await factory.User.create();
      await factory.UserAccount.create({ userId: owner.id, name: "Jane Doe" });
      await factory.UserAccount.create({ userId: member.id });
      await factory.TeamUser.create({
        teamId: account.teamId,
        userId: owner.id,
        userLevel: "owner",
      });
      // A member has no billing permission, so gets no email.
      await factory.TeamUser.create({
        teamId: account.teamId,
        userId: member.id,
        userLevel: "member",
      });
      const subscription: Partial<Subscription> = {
        accountId: account.id,
        planId: plan.id,
        provider,
        includedScreenshots: INCLUDED_SCREENSHOTS,
        currency: input.currency ?? "usd",
        additionalScreenshotPrice:
          input.additionalScreenshotPrice === undefined
            ? 0.003
            : input.additionalScreenshotPrice,
        additionalStorybookScreenshotPrice: 0.0015,
        createdAt: input.createdAt ?? "2026-06-12T00:00:00.000Z",
        startDate: START_DATE,
        status: "active",
      };
      if (provider === "stripe") {
        subscription.stripeSubscriptionId = `sub_${account.id}`;
        subscription.subscriberId = owner.id;
      }
      await factory.Subscription.create(subscription);
      return { slug: account.slug, teamId: account.teamId };
    });
  },
});

/**
 * A build of the team's last period, billed `billed` screenshots, holding a
 * screenshot with its ARIA snapshot attached and ARIA snapshots that are not.
 */
async function createBuild(slug: string, billed: number) {
  const account = await Account.query().findOne({ slug }).throwIfNotFound();
  const project = await factory.Project.create({ accountId: account.id });
  const bucket = await factory.ScreenshotBucket.create({
    projectId: project.id,
    screenshotCount: billed,
    completedAt: IN_LAST_PERIOD,
  });
  const [image, yaml] = await Promise.all([
    factory.File.create({ type: "screenshot", contentType: "image/png" }),
    factory.File.create({ type: "screenshot", contentType: "text/yaml" }),
  ]);
  const snapshot = (name: string, fileId: string, parentName?: string) =>
    factory.Screenshot.create({
      screenshotBucketId: bucket.id,
      name,
      fileId,
      parentName: parentName ?? null,
    });
  await snapshot("home.png", image.id);
  await snapshot("home.aria.yml", yaml.id, "home.png");
  await snapshot("standalone.aria.yml", yaml.id);
  // A screenshot passing as an attached ARIA snapshot stays billed.
  await snapshot("about.png", image.id);
  await snapshot("about.aria.yml", image.id, "about.png");
}

function findTeam(
  audience: Awaited<ReturnType<typeof getPricingChangeAudience>>,
  slug: string,
) {
  return audience.teams.find((team) => team.subscription.account.slug === slug);
}

function findSkipReason(
  audience: Awaited<ReturnType<typeof getPricingChangeAudience>>,
  slug: string,
) {
  return audience.skipped.find(
    (skipped) => skipped.subscription.account.slug === slug,
  )?.reason;
}

describe("getPricingChangeAudience", () => {
  test("prices the last period of a team on the list price", async ({
    createTeam,
  }) => {
    const { slug } = await createTeam({ currency: "eur" });
    await createBuild(slug, 11_000);

    const team = findTeam(await getPricingChangeAudience(), slug);

    expect(team?.recipients.map((recipient) => recipient.name)).toEqual([
      "Jane",
    ]);
    expect(team?.data).toEqual({
      kind: "price",
      team: { name: expect.any(String), slug },
      currency: "eur",
      storybookScreenshotPrice: 0.0015,
      lastPeriod: {
        from: new Date("2026-11-12T00:00:00.000Z"),
        to: new Date("2026-12-12T00:00:00.000Z"),
        attachedAriaSnapshots: 1,
        // 10,000 extra at 0.004 is 40, 9,999 at 0.003 is 29.997.
        savings: 10,
      },
    });
  });

  test("leaves out contracts and teams that subscribed at the new price", async ({
    createTeam,
  }) => {
    const enterprise = await createTeam({ planName: "enterprise" });
    const negotiated = await createTeam({ additionalScreenshotPrice: 0.002 });
    const notMoved = await createTeam({ additionalScreenshotPrice: 0.004 });
    const recent = await createTeam({ createdAt: new Date().toISOString() });

    const audience = await getPricingChangeAudience();

    expect(audience.teams).toEqual([]);
    expect(findSkipReason(audience, enterprise.slug)).toBe("Enterprise plan");
    expect(findSkipReason(audience, negotiated.slug)).toBe(
      "negotiated price (0.002)",
    );
    expect(findSkipReason(audience, notMoved.slug)).toBe(
      "still on the old price, move it first",
    );
    expect(findSkipReason(audience, recent.slug)).toBe(
      "subscribed after the change",
    );
  });

  test("emails a team billed by plan only about its attached ARIA snapshots", async ({
    createTeam,
  }) => {
    const withAria = await createTeam({
      provider: "github",
      additionalScreenshotPrice: null,
    });
    await createBuild(withAria.slug, 100);
    const withoutAria = await createTeam({
      provider: "github",
      additionalScreenshotPrice: null,
    });

    const audience = await getPricingChangeAudience();

    expect(findTeam(audience, withAria.slug)?.data).toEqual({
      kind: "aria",
      team: { name: expect.any(String), slug: withAria.slug },
      lastPeriod: {
        from: new Date("2026-11-12T00:00:00.000Z"),
        to: new Date("2026-12-12T00:00:00.000Z"),
        attachedAriaSnapshots: 1,
      },
    });
    expect(findSkipReason(audience, withoutAria.slug)).toBe(
      "no attached ARIA snapshot",
    );
  });
});

describe("sendPricingChangeEmail", () => {
  test("emails each billing user once and records the team", async ({
    createTeam,
  }) => {
    const { slug, teamId } = await createTeam();
    const author = await factory.User.create({ staff: true });
    const team = findTeam(await getPricingChangeAudience(), slug);
    invariant(team, "The team is in the audience");

    await sendPricingChangeEmail({ team, authorId: author.id });

    const [recipient] = team.recipients;
    invariant(recipient, "The team has a recipient");
    expect(vi.mocked(sendEmailTemplate).mock.calls).toEqual([
      [
        {
          template: "pricing_change",
          data: { ...team.data, userName: "Jane" },
          to: [recipient.email],
          idempotencyKey: `arg-593-pricing-change-${teamId}-${recipient.id}`,
        },
      ],
    ]);
    const outreach = await TeamOutreach.query().where({ teamId });
    expect(outreach).toMatchObject([
      { type: "pricing_change", userId: author.id },
    ]);
    // A second run leaves the team out.
    const again = await getPricingChangeAudience();
    expect(findTeam(again, slug)).toBeUndefined();
    expect(findSkipReason(again, slug)).toBeUndefined();
  });
});
