import "../setup";
import { teamAvatarJob } from "@/account/domain-avatar";
import { processInactiveAccounts } from "@/account/inactivity";
import { revokeExposedApiKeys } from "@/api-key-exposure";
import { checkExpiringSamlCertificates } from "@/auth/saml-certificate-expiration";
import { automationEmailConfirmationJob } from "@/automation/actions/sendEmail/confirmation-job";
import { job as automationActionRunJob } from "@/automation/job";
import { runScheduledAutomationRules } from "@/automation/schedule";
import { resumeDueAutomationRuns } from "@/automation/wait";
import { job as buildJob } from "@/build";
import { job as buildNotificationJob } from "@/build-notification";
import { partialBuildJob } from "@/build/partial";
import { commitJob } from "@/commit/job";
import config from "@/config";
import {
  billIncreaseAlertJob,
  enqueueBillIncreaseAlerts,
} from "@/database/services/bill-increase-alert";
import { purgeClosedAccounts } from "@/database/services/closed-account";
import {
  enqueueMonthlyReports,
  monthlyReportJob,
} from "@/database/services/monthly-report";
import { job as deploymentNotificationJob } from "@/deployment-notification";
import { reconcilePendingCustomDomains } from "@/deployment/custom-domain";
import { purgeProjectEvents } from "@/event/feed";
import { githubDeploymentJob } from "@/github-deployment/job";
import { githubPullRequestJob } from "@/github-pull-request/job";
import { syncGithubMarketplacePlanPrices } from "@/github/marketplace";
import { createJobWorker } from "@/job-core";
import logger from "@/logger";
import { mediaDiffJob } from "@/media/diff-job";
import { purgeExpiredMedia } from "@/media/purge";
import { notificationMessageJob } from "@/notification/message-job";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { purgeAbandonedClients } from "@/oauth/clients";
import { originPullRequestJob } from "@/origin-pull-request/job";
import { originInstallationSyncJob } from "@/origin/synchronize-job";
import { warnExpiringProjectTokens } from "@/project-token/expiration";
import { purgeDeletedProjects } from "@/project/purge";
import { job as screenshotDiffJob } from "@/screenshot-diff";
import { checkIsStripeConfigured } from "@/stripe";
import { syncStripeInvoices } from "@/stripe/invoice-mirror";
import { job as synchronizeJob } from "@/synchronize";
import { testRunAnalysisJob } from "@/test-report/analysis-job";
import { testReportJob } from "@/test-report/job";
import { ensureTestReportPartitions } from "@/test-report/partition";
import { purgeExpiredTestReports } from "@/test-report/retention";
import { testRegressionJob } from "@/test-resolution/regression";
import { scheduleCron } from "@/util/cron";
import { startOfUTCMonth } from "@/util/utc-month";
import { webhookDeliveryJob } from "@/webhook/job";

// Even though prod-ro queues are local, every job handler writes to the
// database and to third parties — nothing a worker does makes sense against
// production data, so it refuses to run at all.
if (config.get("target") === "prod-ro") {
  logger.warn(
    "ARGOS_TARGET=prod-ro: the worker does not run against production data, exiting.",
  );
  process.exit(0);
}

// Certificate issuance is not announced, so this is the only thing that moves a
// domain to active. Five minutes keeps "add a domain, see it go live" a
// session-length wait.
scheduleCron("custom-domain-reconcile", "*/5 * * * *", () =>
  reconcilePendingCustomDomains(),
);

scheduleCron("saml-certificate-expiration", "0 * * * *", (context) =>
  checkExpiringSamlCertificates(context.date),
);

scheduleCron("project-token-expiration", "40 * * * *", (context) =>
  warnExpiringProjectTokens(context.date),
);

scheduleCron("exposed-api-key-revocation", "5 * * * *", (context) =>
  revokeExposedApiKeys(context.date),
);

// Media retention. Hourly rather than daily: a 30-day promise measured in hours
// is a promise, and a purge that only runs at midnight piles a day of deletions
// into one pass.
scheduleCron("media-retention", "15 * * * *", (context) =>
  purgeExpiredMedia(context.date),
);

scheduleCron("project-event-retention", "55 * * * *", (context) =>
  purgeProjectEvents(context.date),
);

// Next month's partitions exist before the first report needs them, so no
// ingest waits on the lock that creating one takes.
scheduleCron("test-report-partitions", "10 4 * * *", (context) =>
  ensureTestReportPartitions(startOfUTCMonth(context.date, 1)),
);

scheduleCron("test-report-retention", "20 4 * * *", (context) =>
  purgeExpiredTestReports(context.date),
);

scheduleCron("account-inactivity", "33 * * * *", (context) =>
  processInactiveAccounts(context.date),
);

scheduleCron("closed-account-retention", "50 4 * * *", (context) =>
  purgeClosedAccounts(context.date),
);

// `RUN_BUDGET_MS` in `project/purge.ts` must stay under this interval.
scheduleCron("project-purge", "*/10 * * * *", (context) =>
  purgeDeletedProjects(context.date),
);

// Jobs pushed after their row commits, from a request or a step nothing
// retries. A job pushed from inside another job is left out: the parent's retry
// pushes it again. For notification messages that retry inserts new rows, so
// re-pushing the old ones would send an email twice.
const requeuedJobs = [
  automationActionRunJob,
  automationEmailConfirmationJob,
  buildJob,
  buildNotificationJob,
  commitJob,
  deploymentNotificationJob,
  githubPullRequestJob,
  notificationWorkflowJob,
  originPullRequestJob,
  synchronizeJob,
  testReportJob,
  webhookDeliveryJob,
];
scheduleCron("stalled-job-requeue", "*/10 * * * *", async (context) => {
  await Promise.all(
    requeuedJobs.map((job) => job.requeueStalled(context.date)),
  );
});

// Waits end on the minute: a delay or a review timeout is at least one.
scheduleCron("automation-wait-resume", "* * * * *", (context) =>
  resumeDueAutomationRuns(context.date),
);

// Schedules run on the hour or half hour, read every minute so a time missed
// by a busy worker runs a minute late.
scheduleCron("automation-schedule", "* * * * *", (context) =>
  runScheduledAutomationRules(context.date),
);

// Anonymous client registrations nobody authorized. Hourly, so an abandoned
// registration outlives its day by an hour at most.
scheduleCron("oauth-abandoned-clients", "25 * * * *", (context) =>
  purgeAbandonedClients(context.date),
);

// The safety net under the invoice webhooks: re-reads a window wide enough to
// catch anything a missed delivery left behind. Daily, because the webhooks
// are the live path — the sweep only has to beat an operator noticing.
scheduleCron("stripe-invoice-sync", "45 4 * * *", async (context) => {
  if (!checkIsStripeConfigured()) {
    return;
  }
  const since = new Date(context.date.getTime() - 35 * 24 * 3600 * 1000);
  await syncStripeInvoices({ since });
});

// The Marketplace listing's prices, onto the plans — what the revenue page
// multiplies the active marketplace subscriptions by.
scheduleCron("github-marketplace-prices", "35 4 * * *", async () => {
  if (!config.get("github.appId")) {
    return;
  }
  await syncGithubMarketplacePlanPrices();
});

// Daily rather than monthly: each account's month closes on its own
// subscription anniversary, and the date of the last report on the account
// keeps it to one report per month.
scheduleCron("monthly-report", "0 8 * * *", async () => {
  if (!checkIsStripeConfigured()) {
    return;
  }
  await enqueueMonthlyReports();
});

scheduleCron("bill-increase-alert", "30 8 * * *", async () => {
  if (!checkIsStripeConfigured()) {
    return;
  }
  await enqueueBillIncreaseAlerts();
});

createJobWorker(
  automationActionRunJob,
  automationEmailConfirmationJob,
  billIncreaseAlertJob,
  buildJob,
  buildNotificationJob,
  commitJob,
  deploymentNotificationJob,
  githubDeploymentJob,
  githubPullRequestJob,
  mediaDiffJob,
  notificationMessageJob,
  notificationWorkflowJob,
  originInstallationSyncJob,
  originPullRequestJob,
  partialBuildJob,
  synchronizeJob,
  screenshotDiffJob,
  monthlyReportJob,
  teamAvatarJob,
  testRegressionJob,
  testReportJob,
  testRunAnalysisJob,
  webhookDeliveryJob,
);
