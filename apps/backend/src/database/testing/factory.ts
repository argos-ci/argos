import { randomBytes } from "node:crypto";
import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import {
  PROJECT_TOKEN_PERMISSION_LIST,
  type ProjectTokenPermission,
} from "@argos/schemas/project-token";
import { addDays, addMonths, startOfDay } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import type * as Bolt from "@slack/bolt";
import { FactoryGirl, ModelAdapter } from "factory-girl-ts";
import type { Model, ModelClass, PartialModelObject } from "objection";

import { generateWebhookSecret } from "@/webhook/request";

import * as models from "../models";
import { hashToken } from "../services/crypto";
import { insertProjectToken } from "../services/project-token";

class ObjectionAdapter<
  TEntity extends Model,
  T extends ModelClass<TEntity>,
> implements ModelAdapter<T, Model> {
  get<K extends keyof Model>(model: Model, key: K): Model[K] {
    return model[key];
  }

  // @ts-expect-error problem in factory types
  build(ModelClass: T, props: PartialModelObject<TEntity>): TEntity {
    return ModelClass.fromJson(props);
  }

  async save(model: Model, ModelClass: T): Promise<Model> {
    const saved = await ModelClass.query().insertAndFetch(model.toJSON());
    return saved;
  }
}

FactoryGirl.setAdapter(new ObjectionAdapter());

// Taken from uuid/bytesToUuid.js
const bytesToString = (bytes: Buffer) => {
  let output = "";
  for (let i = 0; i < bytes.length; i += 1) {
    output += (bytes[i]! + 0x100).toString(16).substr(1);
  }
  return output;
};

/**
 * `Instance` narrows what the factory returns, for a model whose definition
 * always sets fields the model types as nullable.
 */
export function defineFactory<
  C extends ModelClass<any>,
  Instance extends InstanceType<C> = InstanceType<C>,
>(modelClass: C, definition: () => PartialModelObject<InstanceType<C>>) {
  return FactoryGirl.define<
    C,
    PartialModelObject<InstanceType<C>>,
    any,
    // @ts-expect-error probably a typing issue in factory
    Instance
  >(modelClass, definition);
}

export const Team = defineFactory(models.Team, () => ({
  defaultUserLevel: "member" as const,
}));

export const User = defineFactory(models.User, () => ({
  email: FactoryGirl.sequence("user.email", (n) => `user-${n}@email.com`),
}));

export const UserEmail = defineFactory(models.UserEmail, () => ({
  userId: User.associate("id") as unknown as string,
  email: FactoryGirl.sequence("userEmail.email", (n) => `user-${n}@email.com`),
  verified: true,
}));

export const UserAccessToken = defineFactory(models.UserAccessToken, () => ({
  userId: User.associate("id") as unknown as string,
  name: FactoryGirl.sequence("userAccessToken.name", (n) => `token-${n}`),
  token: FactoryGirl.sequence("userAccessToken.token", (n) =>
    hashToken(`arp_${n.toString(16).padStart(36, "0")}`),
  ),
  source: "user" as const,
}));

export const GithubAccount = defineFactory(models.GithubAccount, () => ({
  login: FactoryGirl.sequence("githubAccount.login", (n) => `login-${n}`),
  githubId: FactoryGirl.sequence("githubAccount.githubId", (n) => n),
  type: "user" as const,
}));

export const GithubRepository = defineFactory(models.GithubRepository, () => ({
  name: FactoryGirl.sequence("githubRepository.name", (n) => `repo-${n}`),
  private: true,
  defaultBranch: "main",
  githubId: FactoryGirl.sequence("githubRepository.githubId", (n) => n),
  githubAccountId: GithubAccount.associate("id") as unknown as string,
}));

export const GithubInstallation = defineFactory(
  models.GithubInstallation,
  () => ({
    githubId: FactoryGirl.sequence("githubInstallation.githubId", (n) => n),
    deleted: false,
    githubToken: null,
    githubTokenExpiresAt: null,
    app: "main" as const,
    proxy: false,
  }),
);

export const GithubRepositoryInstallation = defineFactory(
  models.GithubRepositoryInstallation,
  () => ({
    githubRepositoryId: GithubRepository.associate("id") as unknown as string,
    githubInstallationId: GithubInstallation.associate(
      "id",
    ) as unknown as string,
  }),
);

export const GitlabProject = defineFactory(models.GitlabProject, () => ({
  name: FactoryGirl.sequence("gitlabProject.name", (n) => `project-${n}`),
  path: FactoryGirl.sequence("gitlabProject.path", (n) => `project-${n}`),
  pathWithNamespace: FactoryGirl.sequence(
    "gitlabProject.pathWithNamespace",
    (n) => `group/project-${n}`,
  ),
  visibility: "private" as const,
  defaultBranch: "main",
  gitlabId: FactoryGirl.sequence("gitlabProject.gitlabId", (n) => n),
  baseUrl: "https://gitlab.com",
}));

export const GitlabUser = defineFactory(models.GitlabUser, () => ({
  name: "Jane",
  username: FactoryGirl.sequence("gitlabUser.username", (n) => `user-${n}`),
  email: FactoryGirl.sequence(
    "gitlabUser.email",
    (n) => `gitlab-user-${n}@example.com`,
  ),
  gitlabId: FactoryGirl.sequence("gitlabUser.gitlabId", (n) => n),
  baseUrl: "https://gitlab.com",
  accessToken: "glpat-access",
  accessTokenExpiresAt: addDays(new Date(), 1).toISOString(),
  refreshToken: "glrt-refresh",
  lastLoggedAt: null,
}));

export const OriginInstallation = defineFactory(
  models.OriginInstallation,
  () => ({
    originId: FactoryGirl.sequence(
      "originInstallation.originId",
      (n) => `i_${n}`,
    ),
    targetSlug: FactoryGirl.sequence(
      "originInstallation.targetSlug",
      (n) => `namespace-${n}`,
    ),
    targetId: FactoryGirl.sequence(
      "originInstallation.targetId",
      (n) => `ns_${n}`,
    ),
    token: null,
    tokenExpiresAt: null,
  }),
);

export const UserAccount = defineFactory(models.Account, () => ({
  userId: User.associate("id") as unknown as string,
  name: FactoryGirl.sequence("account.slug", (n) => `Account ${n}`),
  slug: FactoryGirl.sequence("account.slug", (n) => `account-${n}`),
  githubAccountId: GithubAccount.extend(() => ({ type: "user" })).associate(
    "id",
  ) as unknown as string,
}));

export const Subscription = defineFactory(models.Subscription, () => ({
  planId: Plan.associate("id") as unknown as string,
  accountId: UserAccount.associate("id") as unknown as string,
  startDate: addMonths(startOfDay(new Date()), -2).toISOString(),
  endDate: null,
  provider: "github" as const,
  paymentMethodFilled: false,
  status: "active" as const,
}));

export const StripeInvoice = defineFactory(models.StripeInvoice, () => ({
  stripeInvoiceId: FactoryGirl.sequence("stripeInvoice.id", (n) => `in_${n}`),
  stripeCustomerId: FactoryGirl.sequence(
    "stripeInvoice.customer",
    (n) => `cus_invoice_${n}`,
  ),
  stripeCreatedAt: new Date("2026-01-15").toISOString(),
  status: "paid",
  billingReason: "subscription_cycle",
  currency: "usd",
  total: 10_000,
  totalExcludingTax: 10_000,
  creditedAmountExcludingTax: 0,
}));

export const StripeInvoiceSync = defineFactory(
  models.StripeInvoiceSync,
  () => ({
    sinceDate: new Date("2024-01-01").toISOString(),
    completedAt: new Date().toISOString(),
  }),
);

export const TeamAccount = defineFactory(models.Account, () => ({
  teamId: Team.associate("id") as unknown as string,
  name: FactoryGirl.sequence("account.slug", (n) => `Account ${n}`),
  slug: FactoryGirl.sequence("account.slug", (n) => `account-${n}`),
  githubAccountId: GithubAccount.extend(() => ({
    type: "organization",
  })).associate("id") as unknown as string,
}));

export const Project = defineFactory(models.Project, () => ({
  name: "awesome-project",
  accountId: TeamAccount.associate("id") as unknown as string,
  githubRepositoryId: GithubRepository.associate("id") as unknown as string,
}));

export const ProjectUser = defineFactory(models.ProjectUser, () => ({
  projectId: Project.associate("id") as unknown as string,
  userId: User.associate("id") as unknown as string,
  userLevel: "reviewer" as const,
}));

export const ProjectDomain = defineFactory(models.ProjectDomain, () => ({
  domain: FactoryGirl.sequence(
    "projectDomain.domain",
    (n) => `project-domain-${n}.dev.argos-ci.live`,
  ),
  environment: "production" as const,
  branch: null,
  projectId: Project.associate("id") as unknown as string,
  internal: true,
}));

export const Deployment = defineFactory(models.Deployment, () => ({
  projectId: Project.associate("id") as unknown as string,
  status: "ready" as const,
  environment: "preview" as const,
  branch: "main",
  commitSha: FactoryGirl.sequence("deployment.commitSha", (n) =>
    n.toString(16).padStart(40, "0"),
  ),
  slug: FactoryGirl.sequence("deployment.slug", (n) => `deployment-${n}`),
  githubPullRequestId: null,
}));

export const TestRun = defineFactory(models.TestRun, () => ({
  projectId: Project.associate("id") as unknown as string,
  name: "vitest",
  framework: "vitest",
  shardTotal: 1,
  commit: FactoryGirl.sequence("testRun.commit", (n) =>
    n.toString(16).padStart(40, "0"),
  ),
  branch: "main",
  authSource: "project-token" as const,
  status: "pending" as const,
}));

export const TestRunShard = defineFactory(models.TestRunShard, () => ({
  testRunId: TestRun.associate("id") as unknown as string,
  index: 1,
  sha256: "e".repeat(64),
  jobStatus: "progress" as const,
}));

export const DeploymentAlias = defineFactory(models.DeploymentAlias, () => ({
  deploymentId: Deployment.associate("id") as unknown as string,
  alias: FactoryGirl.sequence("deploymentAlias.alias", (n) => `alias-${n}`),
  type: "branch" as const,
}));

export const DeploymentNotification = defineFactory(
  models.DeploymentNotification,
  () => ({
    deploymentId: Deployment.associate("id") as unknown as string,
    jobStatus: "complete" as const,
    type: "success" as const,
  }),
);

export const ScreenshotBucket = defineFactory<
  typeof models.ScreenshotBucket,
  models.BuildScreenshotBucket
>(models.ScreenshotBucket, () => ({
  name: "default",
  commit: bytesToString(randomBytes(20)),
  branch: "master",
  projectId: Project.associate("id") as unknown as string,
  screenshotCount: 0,
  storybookScreenshotCount: 0,
  complete: true,
  valid: true,
}));

export const Build = defineFactory(models.Build, () => {
  const projectId = Project.associate("id") as unknown as string;
  return {
    createdAt: new Date().toISOString(),
    jobStatus: "complete" as const,
    projectId,
    compareScreenshotBucketId: ScreenshotBucket.extend(() => ({
      projectId,
    })).associate("id") as unknown as string,
    conclusion: "no-changes" as const,
    stats: {
      failure: 0,
      added: 0,
      unchanged: 0,
      changed: 0,
      removed: 0,
      total: 0,
      retryFailure: 0,
      ignored: 0,
    },
  };
});

export const BuildNotification = defineFactory(
  models.BuildNotification,
  () => ({
    buildId: Build.associate("id") as unknown as string,
    jobStatus: "complete" as const,
    type: "no-diff-detected" as const,
  }),
);

/** A test regressed now, after a fix that landed without a commit. */
export const TestResolution = defineFactory(models.TestResolution, () => {
  const now = new Date().toISOString();
  return {
    testId: Test.associate("id") as unknown as string,
    projectId: Project.associate("id") as unknown as string,
    status: "regressed" as const,
    resolvedAt: now,
    landedAt: now,
    regressedAt: now,
  };
});

export const TeamUser = defineFactory(models.TeamUser, () => ({
  userId: User.associate("id") as unknown as string,
  teamId: Team.associate("id") as unknown as string,
  userLevel: "owner" as const,
}));

export const TeamDomain = defineFactory(models.TeamDomain, () => ({
  teamId: Team.associate("id") as unknown as string,
  domain: FactoryGirl.sequence("teamDomain.domain", (n) => `domain-${n}.com`),
}));

export const TeamSamlConfig = defineFactory(models.TeamSamlConfig, () => ({
  accountId: TeamAccount.associate("id") as unknown as string,
  idpEntityId: "https://idp.example.com",
  ssoUrl: "https://idp.example.com/sso",
  signingCertificate: "certificate",
  enabled: true,
}));

export const TeamInvite = defineFactory(models.TeamInvite, () => ({
  teamId: Team.associate("id") as unknown as string,
  email: FactoryGirl.sequence(
    "teamInvite.email",
    (n) => `invite-${n}@email.com`,
  ),
  secret: models.TeamInvite.generateSecret(),
  userLevel: "member" as const,
  invitedById: User.associate("id") as unknown as string,
  expiresAt: addDays(new Date(), 1).toISOString(),
}));

export const ScreenshotDiff = defineFactory(models.ScreenshotDiff, () => ({
  buildId: Build.associate("id") as unknown as string,
  baseScreenshotId: Screenshot.associate("id") as unknown as string,
  compareScreenshotId: Screenshot.associate("id") as unknown as string,
  jobStatus: "complete" as const,
  score: 0,
}));

export const BuildReview = defineFactory(models.BuildReview, () => ({
  buildId: Build.associate("id") as unknown as string,
  userId: User.associate("id") as unknown as string,
  state: "approved" as const,
}));

export const BuildMergeQueueGhPullRequest = defineFactory(
  models.BuildMergeQueueGhPullRequest,
  () => ({
    buildId: Build.associate("id") as unknown as string,
    githubPullRequestId: PullRequest.associate("id") as unknown as string,
  }),
);

export const Comment = defineFactory(models.Comment, () => ({
  userId: User.associate("id") as unknown as string,
  buildId: Build.associate("id") as unknown as string,
  content: { type: "doc", content: [] },
}));

export const CommentReaction = defineFactory(models.CommentReaction, () => ({
  commentId: Comment.associate("id") as unknown as string,
  userId: User.associate("id") as unknown as string,
  emoji: "thumbsup",
}));

export const CommentMention = defineFactory(models.CommentMention, () => ({
  commentId: Comment.associate("id") as unknown as string,
  type: "user" as const,
  mentionedUserId: User.associate("id") as unknown as string,
}));

export const ScreenshotDiffReview = defineFactory(
  models.ScreenshotDiffReview,
  () => ({
    buildReviewId: BuildReview.associate("id") as unknown as string,
    screenshotDiffId: ScreenshotDiff.associate("id") as unknown as string,
    state: "approved" as const,
  }),
);

export const Test = defineFactory(models.Test, () => ({
  name: "test",
  projectId: Project.associate("id") as unknown as string,
  buildName: "default",
}));

/**
 * A comment posted on a test. Separate from {@link Comment} (which targets a
 * build) because a comment carries exactly one target.
 */
export const TestComment = defineFactory(models.Comment, () => ({
  userId: User.associate("id") as unknown as string,
  testId: Test.associate("id") as unknown as string,
  content: { type: "doc", content: [] },
}));

export const Screenshot = defineFactory(models.Screenshot, () => ({
  name: FactoryGirl.sequence("repository.name", (n) => `screen-${n}`),
  s3Id: "test-s3-id",
  screenshotBucketId: ScreenshotBucket.associate("id") as unknown as string,
  testId: Test.associate("id") as unknown as string,
}));

export const File = defineFactory(models.File, () => ({
  key: FactoryGirl.sequence("file.key", (n) => `key-${n}`),
  width: 10,
  height: 10,
  contentType: "image/png",
}));

export const Plan = defineFactory(models.Plan, () => ({
  name: "pro",
  includedScreenshots: 7000,
  githubPlanId: FactoryGirl.sequence("plan.githubId", (n) => n),
  usageBased: false,
  githubSsoIncluded: true,
  fineGrainedAccessControlIncluded: true,
  interval: "month" as const,
}));

export const SlackInstallation = defineFactory(
  models.SlackInstallation,
  () => ({
    connectedAt: new Date().toISOString(),
    teamId: FactoryGirl.sequence(
      "slackInstallation.teamId",
      (n) => `team-${n}`,
    ),
    teamDomain: FactoryGirl.sequence(
      "slackInstallation.teamDomain",
      (n) => `teamDomain-${n}`,
    ),
    teamName: FactoryGirl.sequence(
      "slackInstallation.teamName",
      (n) => `teamName-${n}`,
    ),
    installation: {
      bot: {
        botUserId: "botUserId",
        botAccessToken: "botAccessToken",
        botScopes: ["chat:write"],
      },
    } as unknown as Bolt.Installation,
  }),
);
export const SlackChannel = defineFactory(models.SlackChannel, () => ({
  slackId: FactoryGirl.sequence("slackChannel.slackId", (n) => `slack-${n}`),
  name: FactoryGirl.sequence("slackChannel.name", (n) => `channel-${n}`),
  slackInstallationId: SlackInstallation.associate("id") as unknown as string,
}));

export const MsTeamsWebhook = defineFactory(models.MsTeamsWebhook, () => ({
  accountId: TeamAccount.associate("id") as unknown as string,
  name: FactoryGirl.sequence("msTeamsWebhook.name", (n) => `channel-${n}`),
  url: FactoryGirl.sequence(
    "msTeamsWebhook.url",
    (n) =>
      `https://prod-00.westeurope.logic.azure.com/workflows/wf-${n}/triggers/manual/paths/invoke`,
  ),
  connectedAt: new Date().toISOString(),
}));

export const DiscordWebhook = defineFactory(models.DiscordWebhook, () => ({
  accountId: TeamAccount.associate("id") as unknown as string,
  name: FactoryGirl.sequence("discordWebhook.name", (n) => `channel-${n}`),
  url: FactoryGirl.sequence(
    "discordWebhook.url",
    (n) => `https://discord.com/api/webhooks/10000000000000000${n}/token-${n}`,
  ),
  connectedAt: new Date().toISOString(),
}));

export const Webhook = defineFactory(models.Webhook, () => ({
  accountId: TeamAccount.associate("id") as unknown as string,
  url: FactoryGirl.sequence(
    "webhook.url",
    (n) => `https://hooks.example.com/argos/${n}`,
  ),
  secret: generateWebhookSecret(),
  events: ["build.completed" as const],
  allProjects: true,
}));

export const ProjectEvent = defineFactory(models.ProjectEvent, () => ({
  projectId: Project.associate("id") as unknown as string,
  name: "build.completed" as const,
  data: { build: { id: "1" } },
}));

export const WebhookDelivery = defineFactory(models.WebhookDelivery, () => ({
  webhookId: Webhook.associate("id") as unknown as string,
  eventId: ProjectEvent.associate("id") as unknown as string,
  jobStatus: "complete" as const,
  attempts: 1,
  conclusion: "success" as const,
  responseStatus: 200,
}));

export const AutomationRule = defineFactory(models.AutomationRule, () => ({
  active: true,
  name: FactoryGirl.sequence("automationRule.name", (n) => `rule-${n}`),
  projectId: Project.associate("id") as unknown as string,
  graph: createLinearAutomationGraph({
    events: ["build.completed"],
    conditions: [],
    actions: [
      { action: "sendSlackMessage", actionPayload: { channelId: "1234" } },
    ],
  }),
}));

export const AutomationActionRun = defineFactory(
  models.AutomationActionRun,
  () => ({
    jobStatus: "pending" as const,
    conclusion: null,
    failureReason: null,
    automationRunId: AutomationRun.associate("id") as unknown as string,
    action: "sendSlackMessage" as const,
    actionPayload: {
      channelId: "1234",
    },
    processedAt: null,
    completedAt: null,
  }),
);

export const AutomationRun = defineFactory(models.AutomationRun, () => ({
  automationRuleId: AutomationRule.associate("id") as unknown as string,
  event: "build.completed" as const,
  buildId: Build.associate("id") as unknown as string,
}));

export const AutomationEmailSubscription = defineFactory(
  models.AutomationEmailSubscription,
  () => ({
    projectId: Project.associate("id") as unknown as string,
    email: FactoryGirl.sequence(
      "automationEmailSubscription.email",
      (n) => `recipient-${n}@example.com`,
    ) as unknown as string,
    secret: models.AutomationEmailSubscription.generateSecret(),
    jobStatus: "complete" as const,
  }),
);

export const Media = defineFactory(models.Media, () => ({
  projectId: Project.associate("id") as unknown as string,
  // A sequence, because a media's identity is its name within its pull request:
  // two `Media.create()` calls with no overrides would otherwise collide on
  // `media_identity_unique` instead of giving a test two media.
  name: FactoryGirl.sequence(
    "media.name",
    (n) => `screenshot-${n}.png`,
  ) as unknown as string,
  state: null,
  description: null,
  visibility: "team" as const,
  shareToken: FactoryGirl.sequence(
    "media.shareToken",
    (n) => `share-token-${n}`,
  ),
}));

export const MediaVersion = defineFactory(models.MediaVersion, () => ({
  mediaId: Media.associate("id") as unknown as string,
  number: 1,
  key: `media/test/${bytesToString(randomBytes(32))}.png`,
  mimeType: "image/png",
  sizeBytes: "1024",
  // Uploaded and billed: an unfinalized version is the state the two-step upload
  // passes through, not the one tests usually mean.
  uploadedAt: new Date().toISOString(),
  billedUnits: 1,
}));

/**
 * A media with one uploaded version, which is what every read path requires: a
 * media with no landed version is an in-progress upload, and the list query, the
 * share page and the pull request comment all filter it out.
 *
 * Returns both, because a test usually asserts on the identity (name, share
 * token) and sets up the bytes (key, content type, units) at the same time.
 */
export async function createMediaWithVersion(attributes?: {
  media?: Partial<models.Media>;
  version?: Partial<models.MediaVersion>;
}) {
  const media = await Media.create(attributes?.media ?? {});
  const version = await MediaVersion.create({
    mediaId: media.id,
    number: 1,
    ...attributes?.version,
  });
  return { media, version };
}

export const PullRequest = defineFactory(models.GithubPullRequest, () => ({
  number: 99,
  title: "Fix bug",
  state: "open" as const,
  merged: false,
  mergedAt: null,
  closedAt: null,
  draft: false,
  jobStatus: "complete" as const,
  date: new Date().toISOString(),
  githubRepositoryId: GithubRepository.associate("id") as unknown as string,
}));

/**
 * Create a token linked to projects of a same account, with every permission
 * unless told otherwise. Returns the model and the value to send as a bearer.
 */
export async function createProjectToken(attributes: {
  projects: models.Project[];
  token?: string;
  permissions?: ProjectTokenPermission[];
  expireAt?: string | null;
}) {
  const [project] = attributes.projects;
  invariant(project, "A project token needs a project");
  const token = attributes.token ?? models.ProjectToken.generateToken();
  const projectToken = await insertProjectToken({
    accountId: project.accountId,
    name: "Test token",
    token,
    permissions: attributes.permissions ?? PROJECT_TOKEN_PERMISSION_LIST,
    projectIds: attributes.projects.map((project) => project.id),
    expireAt: attributes.expireAt ?? null,
  });
  return { projectToken, token };
}
