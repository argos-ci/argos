import { describe, expect, it } from "vitest";

import { schema as openAPISchema } from "@/api/schema";
import { schema as graphQLSchema } from "@/graphql/schema";

/**
 * The operations that write and record what they do in the audit log, through
 * GraphQL (`graphql:`) or the REST API (`api:`). See "Audit log" in AGENTS.md.
 */
const AUDITED = new Set([
  "graphql:acceptInvite",
  "graphql:acceptTeamInvite",
  "graphql:addOrUpdateProjectContributor",
  "graphql:addProjectCustomDomain",
  "graphql:addTeamDomain",
  "graphql:cancelInvite",
  "graphql:cancelSubscription",
  "graphql:completeWelcome",
  "graphql:configureTeamSaml",
  "graphql:confirmAccountDeletion",
  "graphql:createAutomationRule",
  "graphql:createDiscordWebhook",
  "graphql:createMsTeamsWebhook",
  "graphql:createProject",
  "graphql:createProjectToken",
  "graphql:createTeam",
  "graphql:createWebhook",
  "graphql:deactivateAutomationRule",
  "graphql:activateAutomationRule",
  "graphql:deleteAutomationRule",
  "graphql:deleteDiscordWebhook",
  "graphql:deleteMsTeamsWebhook",
  "graphql:deleteProject",
  "graphql:deleteProjectToken",
  "graphql:deleteTeam",
  "graphql:deleteWebhook",
  "graphql:disableGitHubSSOOnTeam",
  "graphql:disableSAMLSSOOnTeam",
  "graphql:disableStaticIpOnTeam",
  "graphql:enableGitHubSSOOnTeam",
  "graphql:enableSAMLSSOOnTeam",
  "graphql:enableStaticIpOnTeam",
  "graphql:generateTeamScimToken",
  "graphql:ignoreChange",
  "graphql:importGithubProject",
  "graphql:importGitlabProject",
  "graphql:importOriginProject",
  "graphql:inviteMembers",
  "graphql:joinTeam",
  "graphql:leaveTeam",
  "graphql:linkGithubRepository",
  "graphql:linkGitlabProject",
  "graphql:linkOriginRepository",
  "graphql:removeContributorFromProject",
  "graphql:removeProjectCustomDomain",
  "graphql:removeTeamDomain",
  "graphql:removeTeamSaml",
  "graphql:removeUserFromTeam",
  "graphql:resetInviteLink",
  "graphql:resolveTest",
  "graphql:resumeSubscription",
  "graphql:revokeTeamMemberAccessToken",
  "graphql:revokeTeamMemberAuthorizedApp",
  "graphql:revokeTeamScimToken",
  "graphql:setTeamDefaultUserLevel",
  "graphql:setTeamEnforcedAuthMethod",
  "graphql:setTeamMemberLevel",
  "graphql:transferProject",
  "graphql:unignoreChange",
  "graphql:uninstallSlack",
  "graphql:unlinkGithubRepository",
  "graphql:unlinkGitlabProject",
  "graphql:unlinkOriginRepository",
  "graphql:unresolveTest",
  "graphql:updateAccount",
  "graphql:updateAutomationRule",
  "graphql:updateProject",
  "graphql:updateProjectDomain",
  "graphql:updateProjectPrComment",
  "graphql:updateProjectToken",
  "api:addTeamDomain",
  "api:cancelAccountInvite",
  "api:createAccountInvites",
  "api:createAccountProjectToken",
  "api:createAccountWebhook",
  "api:createAutomationRule",
  "api:createProject",
  "api:createProjectToken",
  "api:deactivateAutomationRule",
  "api:activateAutomationRule",
  "api:deleteAutomationRule",
  "api:deleteAccountProjectToken",
  "api:deleteAccountWebhook",
  "api:deleteMedia",
  "api:deleteProjectToken",
  "api:ignoreChange",
  "api:removeAccountMember",
  "api:removeProjectContributor",
  "api:removeTeamDomain",
  "api:resetAccountInviteLink",
  "api:resolveTest",
  "api:setAccountMemberLevel",
  "api:setProjectContributor",
  "api:transferProject",
  "api:unignoreChange",
  "api:unresolveTest",
  "api:updateAccount",
  "api:updateAutomationRule",
  "api:updateProject",
  "api:updateProjectDomain",
]);

/** Why an operation that writes records nothing. */
const NOT_AUDITED: Record<string, string> = {
  "graphql:addBuildComment": "comment",
  "graphql:addBuildReviewers": "review request",
  "graphql:addCommentReaction": "comment",
  "graphql:addMediaComment": "comment",
  "graphql:addTestComment": "comment",
  "graphql:addUserEmail": "personal account",
  "graphql:authenticateWithEmail": "sign-in",
  "graphql:authenticateWithPasskey": "sign-in",
  "graphql:authorizeOAuthConsent": "personal account",
  "graphql:setAutomationEmailSubscription":
    "an address outside the team, acting on its own emails",
  "graphql:checkProjectCustomDomain": "reads the domain status",
  "graphql:createBuildReview": "kept by the build review",
  "graphql:createPasskeyAuthenticationOptions": "sign-in",
  "graphql:createPasskeyRegistrationOptions": "personal account",
  "graphql:createUpload": "upload",
  "graphql:createUserAccessToken": "personal account",
  "graphql:deleteComment": "comment",
  "graphql:deletePasskey": "personal account",
  "graphql:deleteUserAccessToken": "personal account",
  "graphql:deleteUserEmail": "personal account",
  "graphql:disconnectGitHubAuth": "personal account",
  "graphql:disconnectGitLabAuth": "personal account",
  "graphql:disconnectGoogleAuth": "personal account",
  "graphql:dismissReview": "kept by the build review",
  "graphql:extendStaffTrial": "staff",
  "graphql:extendTrial": "trial, granted by Argos",
  "graphql:importTeamSamlMetadata": "reads the metadata, writes nothing",
  "graphql:ping": "writes nothing",
  "graphql:registerPasskey": "personal account",
  "graphql:removeBuildReviewers": "review request",
  "graphql:removeCommentReaction": "comment",
  "graphql:removeTeamAvatar": "cosmetic",
  "graphql:requestAccountDeletion": "sends a confirmation email",
  "graphql:requestEmailSignin": "sign-in",
  "graphql:requestEmailSignup": "sign-in",
  "graphql:resendWebhookDelivery": "delivery",
  "graphql:resolveCommentThread": "comment",
  "graphql:revokeAllUserSessions": "personal account",
  "graphql:revokeOAuthGrant": "personal account",
  "graphql:revokeUserSession": "personal account",
  "graphql:sendUserEmailVerification": "personal account",
  "graphql:setMonthlyReportSubscription": "personal preference",
  "graphql:setPrimaryEmail": "personal account",
  "graphql:setStaffCancellationContact": "staff, kept in team_outreach",
  "graphql:setStaffEnterpriseOfferContact": "staff, kept in team_outreach",
  "graphql:setStaffEnterpriseRenewalContact": "staff, kept in team_outreach",
  "graphql:setStaffTeamSponsorship": "staff",
  "graphql:setTeamAvatar": "cosmetic",
  "graphql:setTeamStaffContact": "staff, kept in team_outreach",
  "graphql:startStaffTrial": "staff",
  "graphql:subscribeToBuild": "notification preference",
  "graphql:subscribeToCommentThread": "notification preference",
  "graphql:subscribeToTest": "notification preference",
  "graphql:syncOriginInstallation": "sync",
  "graphql:testAutomation": "sends a test message",
  "graphql:resendAutomationEmailConfirmation":
    "sends a confirmation email again",
  "graphql:testDiscordWebhook": "sends a test message",
  "graphql:testMsTeamsWebhook": "sends a test message",
  "graphql:unresolveCommentThread": "comment",
  "graphql:unsubscribeFromBuild": "notification preference",
  "graphql:unsubscribeFromCommentThread": "notification preference",
  "graphql:unsubscribeFromTest": "notification preference",
  "graphql:updateComment": "comment",
  "graphql:updateNotificationPreference": "personal preference",
  "graphql:updatePasskey": "personal account",
  "graphql:updateUserAccessToken": "personal account",
  "graphql:verifyEmail": "personal account",
  "api:addBuildCommentReaction": "comment",
  "api:addBuildReviewers": "review request",
  "api:addMediaCommentReaction": "comment",
  "api:addTestCommentReaction": "comment",
  "api:createBuild": "CI upload",
  "api:createBuildComment": "comment",
  "api:createDeployment": "CI upload",
  "api:createMedia": "upload",
  "api:createMediaComment": "comment",
  "api:createReview": "kept by the build review",
  "api:createTestReport": "CI upload",
  "api:createTestComment": "comment",
  "api:deleteBuildComment": "comment",
  "api:deleteMediaComment": "comment",
  "api:deleteTestComment": "comment",
  "api:dismissReview": "kept by the build review",
  "api:exchangeGitHubActionsOidcToken": "sign-in",
  "api:exchangeGitHubActionsTokenlessToken": "sign-in",
  "api:finalizeBuilds": "CI upload",
  "api:finalizeDeployment": "CI upload",
  "api:finalizeMedia": "upload",
  "api:finalizeTestReport": "CI upload",
  "api:findBaseline": "reads a baseline",
  "api:getTestDurations": "CI upload",
  "api:removeBuildCommentReaction": "comment",
  "api:removeBuildReviewers": "review request",
  "api:removeMediaCommentReaction": "comment",
  "api:removeTestCommentReaction": "comment",
  "api:resendWebhookDelivery": "delivery",
  "api:resolveBuildCommentThread": "comment",
  "api:resolveMediaCommentThread": "comment",
  "api:resolveTestCommentThread": "comment",
  "api:subscribeBuild": "notification preference",
  "api:subscribeBuildCommentThread": "notification preference",
  "api:subscribeMediaCommentThread": "notification preference",
  "api:subscribeTest": "notification preference",
  "api:subscribeTestCommentThread": "notification preference",
  "api:testAutomationActions": "sends a test message",
  "api:resendAutomationEmailConfirmation": "sends a confirmation email again",
  "api:unresolveBuildCommentThread": "comment",
  "api:unresolveMediaCommentThread": "comment",
  "api:unresolveTestCommentThread": "comment",
  "api:unsubscribeBuild": "notification preference",
  "api:unsubscribeBuildCommentThread": "notification preference",
  "api:unsubscribeMediaCommentThread": "notification preference",
  "api:unsubscribeTest": "notification preference",
  "api:unsubscribeTestCommentThread": "notification preference",
  "api:updateBuild": "CI upload",
  "api:updateBuildComment": "comment",
  "api:updateMedia": "staged media",
  "api:updateMediaComment": "comment",
  "api:updateTestComment": "comment",
};

const WRITE_METHODS = ["post", "put", "patch", "delete"] as const;

function getOperations(): string[] {
  const mutations = Object.keys(
    graphQLSchema.getMutationType()?.getFields() ?? {},
  ).map((name) => `graphql:${name}`);
  const operations = Object.values(openAPISchema.paths ?? {}).flatMap((path) =>
    WRITE_METHODS.flatMap((method) => {
      const operationId = path[method]?.operationId;
      return operationId ? [`api:${operationId}`] : [];
    }),
  );
  return [...mutations, ...operations].sort();
}

describe("audit log coverage", () => {
  it("classifies every operation that writes", () => {
    const operations = getOperations();
    const unclassified = operations.filter(
      (operation) => !AUDITED.has(operation) && !(operation in NOT_AUDITED),
    );
    // A new mutation or REST operation lands here: record what it does with
    // `recordAuditTrail` in the function both APIs share, and list it in
    // `AUDITED`, or say in `NOT_AUDITED` why it changes nothing a team
    // administrator would look for.
    expect(unclassified).toEqual([]);
  });

  it("lists no operation that is gone", () => {
    const operations = new Set(getOperations());
    const stale = [...AUDITED, ...Object.keys(NOT_AUDITED)].filter(
      (operation) => !operations.has(operation),
    );
    expect(stale).toEqual([]);
  });

  it("classifies an operation once", () => {
    const both = [...AUDITED].filter((operation) => operation in NOT_AUDITED);
    expect(both).toEqual([]);
  });
});
