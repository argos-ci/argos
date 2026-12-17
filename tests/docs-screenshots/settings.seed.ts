import {
  ARGOS_ACTOR,
  recordAuditTrail,
  toAuditAccountRef,
} from "../../apps/backend/src/audit-log/record";
import {
  Account,
  AuditTrail,
  GithubAccount,
  GitlabUser,
  GoogleUser,
  Plan,
  ProjectDomain,
  ScreenshotBucket,
  Subscription,
  Team,
  TeamUser,
  User,
  UserAccessToken,
  UserAccessTokenScope,
  UserEmail,
} from "../../apps/backend/src/database/models";
import {
  createProject,
  createTeamAccount,
} from "../../apps/backend/src/database/seeds";
import { hashToken } from "../../apps/backend/src/database/services/crypto";
import { invariant } from "../../packages/util/src/invariant";
import { connectRepository, createPerson } from "./acme";
import { ago, DAY, HOUR, MINUTE } from "./database";

type Member = Awaited<ReturnType<typeof createPerson>>;

export type SettingsSeed = Awaited<ReturnType<typeof seedSettings>>;

/**
 * Ada's account, and the three teams she owns: Acme on Pro, Acme Mobile in its
 * trial, and Acme Labs with GitHub SSO on. Hedy's account has every sign-in
 * method connected.
 */
export async function seedSettings() {
  const pro = await seedPlans();
  const ada = await createPerson("ada", "Ada Lovelace");
  const grace = await createPerson("grace", "Grace Hopper");
  const alan = await createPerson("alan", "Alan Turing");
  const hedy = await createPerson("hedy", "Hedy Lamarr");
  await UserEmail.query().insert([
    { email: "ada@analytical.dev", verified: true, userId: ada.user.id },
    { email: "ada.lovelace@example.com", verified: true, userId: ada.user.id },
  ]);

  const acme = await createTeamAccount({ slug: "acme", name: "Acme" });
  const mobile = await createTeamAccount({
    slug: "acme-mobile",
    name: "Acme Mobile",
  });
  const labs = await createTeamAccount({
    slug: "acme-labs",
    name: "Acme Labs",
    forcedPlanId: pro.withGithubSso.id,
  });
  for (const { team } of [acme, mobile, labs]) {
    await TeamUser.query().insert({
      teamId: team.id,
      userId: ada.user.id,
      userLevel: "owner",
    });
  }
  await TeamUser.query().insert({
    teamId: acme.team.id,
    userId: grace.user.id,
    userLevel: "member",
  });
  await subscribe({ plan: pro.plan, account: acme.account, owner: ada });
  await subscribe({
    plan: pro.plan,
    account: mobile.account,
    owner: ada,
    trial: true,
  });

  const { storefront, organization } = await seedStorefront(acme.account);
  await Team.query()
    .findById(labs.team.id)
    .patch({ ssoGithubAccountId: organization.id });
  await createProject({ accountId: ada.account.id, name: "portfolio" });

  await seedPersonalApiKey(ada, [ada.account, acme.account]);
  await connectSignInMethods(hedy);
  await seedAuditLog({
    accountId: acme.account.id,
    projectId: storefront.id,
    owner: ada,
    member: grace,
    removed: alan,
  });

  return { ada: ada.user, grace: grace.user, hedy: hedy.user, acme };
}

async function seedPlans() {
  const shared = {
    githubPlanId: null,
    fineGrainedAccessControlIncluded: true,
    samlIncluded: true,
    customDomainsIncluded: true,
    interval: "month" as const,
  };
  await Plan.query().insert({
    ...shared,
    name: "free",
    includedScreenshots: 5000,
    stripeProductId: null,
    usageBased: false,
    githubSsoIncluded: false,
    fineGrainedAccessControlIncluded: false,
    samlIncluded: false,
    customDomainsIncluded: false,
  });
  const plan = await Plan.query().insertAndFetch({
    ...shared,
    name: "pro",
    includedScreenshots: 35_000,
    stripeProductId: "prod_pro",
    usageBased: true,
    githubSsoIncluded: false,
  });
  const withGithubSso = await Plan.query().insertAndFetch({
    ...shared,
    name: "enterprise",
    includedScreenshots: 200_000,
    stripeProductId: null,
    usageBased: false,
    githubSsoIncluded: true,
  });
  return { plan, withGithubSso };
}

async function subscribe(args: {
  plan: Plan;
  account: Account;
  owner: Member;
  trial?: boolean;
}) {
  const { plan, account, owner, trial = false } = args;
  await Account.query()
    .findById(account.id)
    .patch({
      stripeCustomerId: `cus_${account.slug}`,
      ...(trial
        ? {}
        : {
            meteredSpendLimitByPeriod: 1000,
            blockWhenSpendLimitIsReached: true,
          }),
    });
  const startDate = ago(trial ? HOUR : 20 * DAY);
  await Subscription.query().insert({
    planId: plan.id,
    accountId: account.id,
    provider: "stripe",
    stripeSubscriptionId: `sub_${account.slug}`,
    subscriberId: owner.user.id,
    startDate,
    endDate: null,
    trialEndDate: trial ? ago(HOUR - 14 * DAY) : null,
    paymentMethodFilled: !trial,
    status: trial ? "trialing" : "active",
    includedScreenshots: plan.includedScreenshots,
    flatPrice: 100,
    additionalScreenshotPrice: 0.004,
    additionalStorybookScreenshotPrice: 0.0015,
    currency: "usd",
    createdAt: startDate,
    updatedAt: startDate,
  });
}

async function seedStorefront(account: Account) {
  const storefront = await createProject({
    accountId: account.id,
    name: "storefront",
    private: true,
  });
  const { organization } = await connectRepository(storefront);
  const domain = {
    projectId: storefront.id,
    environment: "production" as const,
    branch: null,
  };
  await ProjectDomain.query().insert([
    { ...domain, domain: "storefront-acme.argos-ci.live", internal: true },
    {
      ...domain,
      domain: "storybook.acme.com",
      internal: false,
      status: "active",
      activatedAt: ago(30 * DAY),
    },
    {
      ...domain,
      domain: "design.acme.com",
      internal: false,
      status: "pending",
      routingEndpoint: "cname.argos-ci.live",
    },
  ]);
  // The usage the spend limit is measured against.
  await ScreenshotBucket.query().insert({
    name: "default",
    commit: "5a23b6f173d9596a09a73864ab051ea5972e8804",
    branch: "main",
    projectId: storefront.id,
    complete: true,
    valid: true,
    screenshotCount: 172_062,
    storybookScreenshotCount: 0,
    createdAt: ago(2 * DAY),
    updatedAt: ago(2 * DAY),
  });
  return { storefront, organization };
}

async function seedPersonalApiKey({ user }: Member, accounts: Account[]) {
  const key = await UserAccessToken.query().insertAndFetch({
    userId: user.id,
    name: "Argos CLI",
    token: hashToken(UserAccessToken.generateToken()),
    source: "user",
    expireAt: null,
    lastUsedAt: ago(2 * HOUR),
    createdAt: ago(3 * DAY),
    updatedAt: ago(3 * DAY),
  });
  await UserAccessTokenScope.query().insert(
    accounts.map((account) => ({
      userAccessTokenId: key.id,
      accountId: account.id,
    })),
  );
}

async function connectSignInMethods({ user, account }: Member) {
  const { name } = account;
  invariant(name && user.email, "A seeded user without a name or an email");
  const github = await GithubAccount.query().insertAndFetch({
    githubId: 900_002,
    name,
    login: "hedy-acme",
    email: user.email,
    type: "user",
    lastLoggedAt: ago(2 * HOUR),
  });
  const gitlab = await GitlabUser.query().insertAndFetch({
    gitlabId: 900_002,
    baseUrl: "https://gitlab.com",
    name,
    username: "hedy-acme",
    email: user.email,
    accessToken: "made-up",
    accessTokenExpiresAt: ago(-DAY),
    refreshToken: "made-up",
    lastLoggedAt: ago(5 * DAY),
  });
  const google = await GoogleUser.query().insertAndFetch({
    googleId: "900002",
    name,
    primaryEmail: user.email,
    emails: [user.email],
    lastLoggedAt: ago(20 * DAY),
  });
  await Account.query()
    .findById(account.id)
    .patch({ githubAccountId: github.id });
  await User.query()
    .findById(user.id)
    .patch({ gitlabUserId: gitlab.id, googleUserId: google.id });
}

async function seedAuditLog(args: {
  accountId: string;
  projectId: string;
  owner: Member;
  member: Member;
  removed: Member;
}) {
  const { accountId, projectId, owner, member, removed } = args;
  const { user } = owner;
  const session = { type: "session" as const, user };
  const record = async (
    at: number,
    entry: Parameters<typeof recordAuditTrail>[0],
  ) => {
    await recordAuditTrail(entry);
    const last = await AuditTrail.query().orderBy("id", "desc").first();
    invariant(last, "The audit trail was not recorded");
    await last.$query().patch({ date: ago(at) });
  };
  await record(6 * DAY, {
    accountId,
    actor: { type: "scim" },
    action: "member.joined",
    data: {
      member: toAuditAccountRef(member.account),
      level: "member",
      method: "scim",
    },
  });
  await record(3 * DAY, {
    accountId,
    actor: session,
    action: "member.invited",
    data: { email: "katherine@acme.com", level: "contributor" },
  });
  await record(2 * DAY, {
    accountId,
    actor: {
      type: "pat",
      user,
      client: { source: "cli", agent: "claude-code" },
    },
    action: "member.level_changed",
    data: {
      member: toAuditAccountRef(member.account),
      from: "member",
      to: "owner",
    },
  });
  await record(5 * HOUR, {
    accountId,
    projectId,
    actor: session,
    action: "project.updated",
    data: {
      changes: [
        { field: "private", from: false, to: true },
        { field: "defaultBaseBranch", from: "main", to: "develop" },
      ],
    },
  });
  await record(2 * HOUR, {
    accountId,
    actor: { type: "oauth", user, client: { source: "mcp", agent: "claude" } },
    action: "project_token.revoked",
    data: { name: "GitHub Actions" },
  });
  await record(12 * MINUTE, {
    accountId,
    actor: ARGOS_ACTOR,
    action: "member.removed",
    data: { member: toAuditAccountRef(removed.account) },
  });
}
