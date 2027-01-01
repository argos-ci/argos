import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";

import { createSession } from "@/auth/session";
import { formatCommentId } from "@/comment/id";
import config from "@/config";
import { createGraphqlDocument } from "@/dast/graphql";
import { createRestDocument } from "@/dast/rest";
import { SAMPLE_ID, type ScanValues } from "@/dast/values";
import { hashToken } from "@/database/services/crypto";
import { transaction } from "@/database/transaction";
import { formatTestChangeId, formatTestId } from "@/util/test-id";

import {
  AutomationRule,
  BuildReview,
  Comment,
  Plan,
  ProjectToken,
  ScreenshotDiff,
  TeamUser,
  TestCase,
  UserAccessToken,
  UserAccessTokenScope,
  Webhook,
} from "../models";
import {
  commentDoc,
  createBuildScenario,
  createMediaScenario,
  createProject,
  createTeamAccount,
  createTestCaseScenario,
  createUserAccount,
} from "../seeds";

/**
 * Seeds what the DAST scan (`scripts/dast-scan.sh`) signs in with: a user
 * owning a team on a paid plan, a project with builds, a session and a
 * personal API key, named after the scan given as argument. Prints the
 * credentials, the project and, for an API, the OpenAPI document of the
 * requests to attack, filled with the ids of what it seeded.
 *
 * Usage: `node dist/database/bin/seed-dast.js <scan>`
 *
 * Run against the throwaway database of the scan only: it writes to whatever
 * `DATABASE_URL` names.
 */
const scan = process.argv[2];
invariant(scan, "Usage: seed-dast.js <scan>");

/** The scan's own network answers this host, so no delivery leaves it. */
const WEBHOOK_URL = "https://app.argos-ci.com/webhook";

// Each scan seeds its own user, on the plan the first one created.
const plan =
  (await Plan.query().findOne({ name: "pro" })) ??
  (await Plan.query().insertAndFetch({
    name: "pro",
    includedScreenshots: 35000,
    githubPlanId: null,
    stripeProductId: null,
    usageBased: true,
    githubSsoIncluded: true,
    fineGrainedAccessControlIncluded: true,
    samlIncluded: true,
    interval: "month",
  }));
const user = await createUserAccount({
  email: `dast-${scan}@example.com`,
  name: "DAST Scanner",
  slug: `dast-${scan}`,
});
const team = await createTeamAccount({
  slug: `dast-${scan}-team`,
  name: "DAST Team",
  forcedPlanId: plan.id,
});
const colleague = await createUserAccount({
  email: `dast-${scan}-colleague@example.com`,
  name: "DAST Colleague",
  slug: `dast-${scan}-colleague`,
});
await TeamUser.query().insert([
  { teamId: team.team.id, userId: user.user.id, userLevel: "owner" },
  { teamId: team.team.id, userId: colleague.user.id, userLevel: "member" },
]);
const projectApiKey = ProjectToken.generateToken();
const project = await createProject({
  accountId: team.account.id,
  name: "dast-project",
  token: projectApiKey,
});
const { diffDetectedBuild } = await createBuildScenario({
  projectId: project.id,
  userId: user.user.id,
});
await createTestCaseScenario({ projectId: project.id });
const { after: media } = await createMediaScenario({
  projectId: project.id,
  commentAuthorId: user.user.id,
});

const { rawToken: sessionToken } = await createSession({
  userId: user.user.id,
  method: "email",
});

const apiKey = UserAccessToken.generateToken();
await transaction(async (trx) => {
  const accessToken = await UserAccessToken.query(trx).insertAndFetch({
    userId: user.user.id,
    name: "DAST scan",
    token: hashToken(apiKey),
    lastUsedAt: null,
    expireAt: null,
    source: "user",
  });
  await UserAccessTokenScope.query(trx).insert([
    {
      userAccessTokenId: accessToken.id,
      accountId: user.account.id,
      authMethod: null,
    },
    {
      userAccessTokenId: accessToken.id,
      accountId: team.account.id,
      authMethod: "email",
    },
  ]);
});

const values = await seedRequestValues();

const openapi =
  scan === "graphql"
    ? createGraphqlDocument(values.graphql)
    : scan === "rest"
      ? createRestDocument(values.rest)
      : null;
const seeded = {
  sessionToken,
  apiKey,
  projectApiKey,
  projectId: project.id,
  projectPath: `${team.account.slug}/${project.name}`,
  openapi,
};

// The process logs to stdout too: the script reads the line after the marker.
// Exits once written: stdout to a pipe is asynchronous.
process.stdout.write(`DAST_SEED ${JSON.stringify(seeded)}\n`, () =>
  process.exit(0),
);

/** Seeds the rest of what the APIs name by id, and lists it by name. */
async function seedRequestValues(): Promise<{
  graphql: ScanValues;
  rest: ScanValues;
}> {
  const webhook = await Webhook.query().insertAndFetch({
    accountId: team.account.id,
    url: WEBHOOK_URL,
    secret: "whsec_dast",
    events: ["build.completed"],
    allProjects: true,
  });
  const actionPayload = { webhookId: webhook.id };
  const rule = await AutomationRule.query().insertAndFetch({
    projectId: project.id,
    name: "DAST rule",
    active: true,
    graph: createLinearAutomationGraph({
      events: ["build.completed"],
      conditions: [],
      actions: [{ action: "callWebhook", actionPayload }],
    }),
  });
  const actions = [{ type: "callWebhook", payload: actionPayload }];
  const diff = await ScreenshotDiff.query()
    .where("buildId", diffDetectedBuild.id)
    .whereNotNull("testId")
    .whereNotNull("s3Id")
    .first()
    .throwIfNotFound();
  const { testId } = diff;
  invariant(testId, "Selected on its test");
  const fingerprint = "dastchange";
  await diff.$query().patch({ fingerprint });
  const review = await BuildReview.query().insertAndFetch({
    buildId: diffDetectedBuild.id,
    userId: user.user.id,
    state: "rejected",
  });
  const projectToken = await ProjectToken.query()
    .findOne({ accountId: team.account.id })
    .throwIfNotFound();
  const testCase = await TestCase.query()
    .findOne({ projectId: project.id })
    .throwIfNotFound();
  const mediaComment = await Comment.query()
    .findOne({ mediaId: media.id })
    .throwIfNotFound();
  const [buildComment, testComment] = await Comment.query().insertAndFetch([
    {
      buildId: diffDetectedBuild.id,
      userId: user.user.id,
      content: commentDoc("Is this on purpose?"),
    },
    {
      testId,
      userId: user.user.id,
      content: commentDoc("This one is flaky."),
    },
  ]);
  invariant(buildComment && testComment, "Both comments are inserted");

  const projectName = project.name;
  const projectDomain = `dast-${scan}.${config.get("deployments.baseDomain")}`;
  const publicTestId = formatTestId({ projectName, testId });
  const changeId = formatTestChangeId({ projectName, testId, fingerprint });
  const shared: ScanValues = {
    accountSlug: team.account.slug,
    body: commentDoc("DAST"),
    buildId: diffDetectedBuild.id,
    changeId,
    // Of the user's verified email address.
    domain: "example.com",
    emoji: "👍",
    graph: createLinearAutomationGraph({
      events: ["build.completed"],
      conditions: [],
      actions,
    }),
    mediaId: media.id,
    reviewId: review.id,
    screenshotDiffId: diff.id,
    testId: publicTestId,
    timeZone: "Europe/Paris",
    // A new name would take the project away from the requests after it.
    "updateProject.name": undefined,
    "updateProjectDomain.domain": projectDomain,
    url: WEBHOOK_URL,
    userIds: [colleague.account.id],
  };
  return {
    graphql: {
      ...shared,
      accountId: team.account.id,
      "accountById.id": team.account.id,
      accountIds: [team.account.id],
      "activateAutomationRule.id": rule.id,
      after: 0,
      anchor: { point: { x: 0.5, y: 0.5 } },
      "auditLog.actions": ["member.joined"],
      // Closes the team to the domain: the scan's user has no company email.
      autoJoinDomain: undefined,
      autoJoinTeamSlug: undefined,
      "automationRule.id": rule.id,
      "build.number": diffDetectedBuild.number,
      commentId: formatCommentId(buildComment.id),
      commit: "a".repeat(40),
      "deactivateAutomationRule.id": rule.id,
      email: "dast@example.com",
      "disconnectGitHubAuth.accountId": user.account.id,
      "disconnectGitLabAuth.accountId": user.account.id,
      "disconnectGoogleAuth.accountId": user.account.id,
      first: 10,
      projectId: project.id,
      "projectById.id": project.id,
      projectIds: [project.id],
      projectName,
      "requestAccountDeletion.accountId": user.account.id,
      "sendUserEmailVerification.email": user.user.email,
      "setPrimaryEmail.email": user.user.email,
      "setTeamMemberLevel.userAccountId": colleague.account.id,
      shareToken: media.shareToken,
      slug: team.account.slug,
      teamAccountId: team.account.id,
      "teamById.id": team.account.id,
      "test.id": publicTestId,
      "testAutomation.actions": actions,
      "testAutomation.event": "build.completed",
      // These would take the team away from the operations after them.
      "deleteTeam.accountId": SAMPLE_ID,
      "leaveTeam.teamAccountId": SAMPLE_ID,
      "setTeamEnforcedAuthMethod.teamAccountId": SAMPLE_ID,
      "updateAccount.slug": undefined,
      // Checked with GitLab.
      "updateAccount.gitlabAccessToken": undefined,
      "updateAccount.id": team.account.id,
      "updateAutomationRule.id": rule.id,
      "updateComment.id": formatCommentId(buildComment.id),
      "updateProject.id": project.id,
      "updateProjectToken.id": projectToken.id,
      "webhook.id": webhook.id,
    },
    rest: {
      ...shared,
      "audit-log.actions": "member.joined",
      "automation-actions.actions": actions,
      // A rule takes these or `graph`.
      "automation-rules.actions": undefined,
      "automation-rules.conditions": undefined,
      "automation-rules.events": undefined,
      buildNumber: diffDetectedBuild.number,
      contentType: "image/png",
      // A merge queue and a pull request need a GitHub repository.
      "createBuild.mergeQueue": undefined,
      "createBuild.mergeQueuePrNumbers": undefined,
      prNumber: undefined,
      // A skipped build takes no files.
      "createBuild.skipped": false,
      // A deployment takes this or `files`.
      "createDeployment.url": undefined,
      "createMedia.project": `${team.account.slug}/${projectName}`,
      levels: "owner",
      limit: 10,
      maxAgeMs: 86_400_000,
      needsReview: true,
      owner: team.account.slug,
      page: 1,
      perPage: 10,
      project: projectName,
      projectNames: [projectName],
      projects: [projectName],
      ruleId: rule.id,
      snapshots: [{ id: diff.id, conclusion: "APPROVE" }],
      specVersion: "0.3.0",
      testCaseId: testCase.id,
      // Deprecated, and refused next to `diff`.
      threshold: undefined,
      userId: colleague.account.id,
      webhookId: webhook.id,
      "builds.commentId": formatCommentId(buildComment.id),
      "media.commentId": formatCommentId(mediaComment.id),
      "tests.commentId": formatCommentId(testComment.id),
    },
  };
}
