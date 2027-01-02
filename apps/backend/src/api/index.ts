import { ScreenshotMetadataJSONSchema } from "@argos/schemas/screenshot-metadata";
import cors from "cors";
import { Router } from "express";
import { stringify } from "yaml";

import {
  cancelAccountInvite,
  createAccountInvites,
  listAccountInvites,
  resetAccountInviteLink,
} from "./handlers/accountInvites";
import { addCommentReaction } from "./handlers/addCommentReaction";
import {
  getAutomationActionTargetsHandler,
  resendAutomationEmailConfirmationHandler,
  testAutomationActionsHandler,
} from "./handlers/automationActions";
import {
  activateAutomationRule,
  createAutomationRule,
  deactivateAutomationRule,
  deleteAutomationRule,
  getAutomationRule,
  listAutomationRules,
  updateAutomationRule,
} from "./handlers/automationRules";
import { listAutomationRuleRuns } from "./handlers/automationRuns";
import { buildExplanations } from "./handlers/buildExplanations";
import {
  addBuildReviewers,
  listBuildReviewers,
  removeBuildReviewers,
} from "./handlers/buildReviewers";
import { createBuild } from "./handlers/createBuild";
import { createComment } from "./handlers/createComment";
import { createDeployment } from "./handlers/createDeployment";
import { createProject } from "./handlers/createProject";
import { createReview } from "./handlers/createReview";
import { deleteComment } from "./handlers/deleteComment";
import { dismissReview } from "./handlers/dismissReview";
import { exchangeGitHubActionsOidcToken } from "./handlers/exchangeGitHubActionsOidcToken";
import { exchangeGitHubActionsTokenlessToken } from "./handlers/exchangeGitHubActionsTokenlessToken";
import { finalizeBuilds } from "./handlers/finalizeBuilds";
import { finalizeDeployment } from "./handlers/finalizeDeployment";
import { findBaseline } from "./handlers/findBaseline";
import { getAccount, updateAccount } from "./handlers/getAccount";
import { getAccountAnalytics } from "./handlers/getAccountAnalytics";
import { getAccountTestMinutes } from "./handlers/getAccountTestMinutes";
import { getAuthProject } from "./handlers/getAuthProject";
import { getBuild } from "./handlers/getBuild";
import { getBuildSummary } from "./handlers/getBuildSummary";
import { getComment } from "./handlers/getComment";
import { getDeployment } from "./handlers/getDeployment";
import { getMe } from "./handlers/getMe";
import { getProject } from "./handlers/getProject";
import { getTest } from "./handlers/getTest";
import { ignoreChange, unignoreChange } from "./handlers/ignoreChange";
import { listAccountAuditLog } from "./handlers/listAccountAuditLog";
import { listAccountMembers } from "./handlers/listAccountMembers";
import { listBuildDiffs } from "./handlers/listBuildDiffs";
import { listBuilds } from "./handlers/listBuilds";
import { listComments } from "./handlers/listComments";
import { listIgnoredChanges } from "./handlers/listIgnoredChanges";
import { listProjectEventsHandler } from "./handlers/listProjectEvents";
import { listProjects } from "./handlers/listProjects";
import { listReviews } from "./handlers/listReviews";
import { listTestChanges } from "./handlers/listTestChanges";
import { listTests } from "./handlers/listTests";
import {
  createMediaHandler,
  deleteMediaHandler,
  finalizeMediaHandler,
  getMediaHandler,
  listMediaHandler,
  listMediaVersionsHandler,
  updateMediaHandler,
} from "./handlers/media";
import {
  listProjectContributors,
  removeProjectContributorHandler,
  setProjectContributor,
} from "./handlers/projectContributors";
import {
  getProjectDomain,
  listProjectDeployments,
  updateProjectDomain,
} from "./handlers/projectDeployments";
import {
  createAccountProjectTokenHandler,
  createProjectTokenHandler,
  deleteAccountProjectTokenHandler,
  deleteProjectTokenHandler,
  listAccountProjectTokensHandler,
  listProjectTokensHandler,
} from "./handlers/projectTokens";
import { removeCommentReaction } from "./handlers/removeCommentReaction";
import {
  resolveCommentThread,
  unresolveCommentThread,
} from "./handlers/resolveCommentThread";
import { resolveDeploymentDomain } from "./handlers/resolveDeploymentDomain";
import { resolveTest, unresolveTest } from "./handlers/resolveTest";
import {
  subscribeBuild,
  subscribeTest,
  unsubscribeBuild,
  unsubscribeTest,
} from "./handlers/subscribeBuild";
import {
  subscribeCommentThread,
  unsubscribeCommentThread,
} from "./handlers/subscribeCommentThread";
import {
  addTeamDomainHandler,
  listTeamDomainsHandler,
  removeTeamDomainHandler,
} from "./handlers/teamDomains";
import {
  getTestCaseHandler,
  listTestCaseRunsHandler,
  listTestCasesHandler,
  listTestCaseVariantsHandler,
} from "./handlers/testCases";
import {
  getTestInsightsHandler,
  listTestRunsHandler,
} from "./handlers/testInsights";
import {
  createTestReportHandler,
  finalizeTestReportHandler,
  getTestDurationsHandler,
} from "./handlers/testReports";
import { transferProject } from "./handlers/transferProject";
import {
  removeAccountMember,
  setAccountMemberLevel,
} from "./handlers/updateAccountMember";
import { updateBuild } from "./handlers/updateBuild";
import { updateComment } from "./handlers/updateComment";
import { updateProject } from "./handlers/updateProject";
import {
  createAccountWebhookHandler,
  deleteAccountWebhookHandler,
  getAccountWebhookHandler,
  getWebhookDeliveryHandler,
  listAccountWebhooksHandler,
  listWebhookDeliveriesHandler,
  resendWebhookDeliveryHandler,
} from "./handlers/webhooks";
import { schema } from "./schema";
import { errorHandler, registerHandler } from "./util";

const router: Router = Router();

// CORS

router.get("/screenshot-metadata.json", (_req, res) => {
  res.json(ScreenshotMetadataJSONSchema);
});

// Expose the OpenAPI schema as YAML
router.get(
  "/openapi.yaml",
  cors({
    // Allow the Swagger editor to access the OpenAPI schema
    origin: ["https://editor.swagger.io", "https://editor-next.swagger.io"],
  }),
  (_req, res) => {
    res.set("Content-Type", "text/yaml");
    const yamlSchema = stringify(schema, {
      aliasDuplicateObjects: false,
    });
    res.send(yamlSchema);
  },
);

// Register the handlers.
registerHandler(router, createBuild);
registerHandler(router, createProject);
registerHandler(router, createReview);
registerHandler(router, listReviews);
registerHandler(router, dismissReview);
registerHandler(router, buildExplanations);
registerHandler(router, listComments);
registerHandler(router, createComment);
registerHandler(router, getComment);
registerHandler(router, updateComment);
registerHandler(router, deleteComment);
registerHandler(router, addCommentReaction);
registerHandler(router, removeCommentReaction);
registerHandler(router, resolveCommentThread);
registerHandler(router, unresolveCommentThread);
registerHandler(router, subscribeCommentThread);
registerHandler(router, unsubscribeCommentThread);
registerHandler(router, exchangeGitHubActionsOidcToken);
registerHandler(router, exchangeGitHubActionsTokenlessToken);
registerHandler(router, createDeployment);
registerHandler(router, finalizeBuilds);
registerHandler(router, findBaseline);
registerHandler(router, finalizeDeployment);
registerHandler(router, getDeployment);
registerHandler(router, getAccountAnalytics);
registerHandler(router, getAccountTestMinutes);
registerHandler(router, getMe);
registerHandler(router, getAuthProject);
registerHandler(router, getBuild);
registerHandler(router, getBuildSummary);
registerHandler(router, listBuildDiffs);
registerHandler(router, ignoreChange);
registerHandler(router, unignoreChange);
registerHandler(router, resolveTest);
registerHandler(router, unresolveTest);
registerHandler(router, getProject);
registerHandler(router, getTest);
registerHandler(router, listTestChanges);
registerHandler(router, listBuilds);
registerHandler(router, listProjects);
registerHandler(router, listProjectEventsHandler);
registerHandler(router, resolveDeploymentDomain);
registerHandler(router, updateBuild);
registerHandler(router, listAccountMembers);
registerHandler(router, listAccountAuditLog);
registerHandler(router, setAccountMemberLevel);
registerHandler(router, removeAccountMember);
registerHandler(router, listAccountInvites);
registerHandler(router, createAccountInvites);
registerHandler(router, cancelAccountInvite);
registerHandler(router, resetAccountInviteLink);
registerHandler(router, updateProject);
registerHandler(router, transferProject);
registerHandler(router, listTests);
registerHandler(router, getTestInsightsHandler);
registerHandler(router, listTestRunsHandler);
registerHandler(router, listTestCasesHandler);
registerHandler(router, listTestCaseVariantsHandler);
registerHandler(router, getTestCaseHandler);
registerHandler(router, listTestCaseRunsHandler);
registerHandler(router, listIgnoredChanges);
registerHandler(router, listBuildReviewers);
registerHandler(router, addBuildReviewers);
registerHandler(router, removeBuildReviewers);
registerHandler(router, subscribeBuild);
registerHandler(router, unsubscribeBuild);
registerHandler(router, subscribeTest);
registerHandler(router, unsubscribeTest);
registerHandler(router, getAccount);
registerHandler(router, updateAccount);
registerHandler(router, listProjectContributors);
registerHandler(router, listProjectTokensHandler);
registerHandler(router, createProjectTokenHandler);
registerHandler(router, deleteProjectTokenHandler);
registerHandler(router, listAccountProjectTokensHandler);
registerHandler(router, createAccountProjectTokenHandler);
registerHandler(router, deleteAccountProjectTokenHandler);
registerHandler(router, listAccountWebhooksHandler);
registerHandler(router, createAccountWebhookHandler);
registerHandler(router, getAccountWebhookHandler);
registerHandler(router, deleteAccountWebhookHandler);
registerHandler(router, listWebhookDeliveriesHandler);
registerHandler(router, getWebhookDeliveryHandler);
registerHandler(router, resendWebhookDeliveryHandler);
registerHandler(router, setProjectContributor);
registerHandler(router, removeProjectContributorHandler);
registerHandler(router, listAutomationRules);
registerHandler(router, getAutomationRule);
registerHandler(router, createAutomationRule);
registerHandler(router, updateAutomationRule);
registerHandler(router, deactivateAutomationRule);
registerHandler(router, activateAutomationRule);
registerHandler(router, deleteAutomationRule);
registerHandler(router, listAutomationRuleRuns);
registerHandler(router, getAutomationActionTargetsHandler);
registerHandler(router, testAutomationActionsHandler);
registerHandler(router, resendAutomationEmailConfirmationHandler);
registerHandler(router, listProjectDeployments);
registerHandler(router, getProjectDomain);
registerHandler(router, updateProjectDomain);
registerHandler(router, listTeamDomainsHandler);
registerHandler(router, addTeamDomainHandler);
registerHandler(router, removeTeamDomainHandler);
registerHandler(router, createMediaHandler);
registerHandler(router, finalizeMediaHandler);
registerHandler(router, getMediaHandler);
registerHandler(router, deleteMediaHandler);
registerHandler(router, updateMediaHandler);
registerHandler(router, listMediaHandler);
registerHandler(router, listMediaVersionsHandler);
registerHandler(router, createTestReportHandler);
registerHandler(router, finalizeTestReportHandler);
registerHandler(router, getTestDurationsHandler);

// Error handlers
router.use(errorHandler);

export { router as openAPIRouter };
