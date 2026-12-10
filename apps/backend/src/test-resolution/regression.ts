import { addDays, startOfDay } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import * as Sentry from "@sentry/node";
import type { WithGraphModel } from "objection";

import type { TestChangeRate } from "@/audit-log/data";
import { recordAuditTrail } from "@/audit-log/record";
import { getProjectEventMessage } from "@/automation";
import { job as automationJob } from "@/automation/job";
import {
  insertAutomationRuns,
  planAutomationRuns,
  setAutomationRunsEvent,
} from "@/automation/triggerAutomation";
import type { AutomationMessage } from "@/automation/types/events";
import { gitProviders } from "@/build/strategy/strategies/ci/base";
import { knex, transaction } from "@/database";
import {
  Build,
  getTestUrl,
  ScreenshotDiff,
  Test,
  TestResolution,
  type AutomationActionRun,
  type NotificationWorkflow,
  type Project,
  type WebhookDelivery,
} from "@/database/models";
import { getTestSubscribedUserIds } from "@/database/services/test-notification-subscription";
import {
  insertProjectEvent,
  prepareProjectEvent,
  pushWebhookDeliveries,
} from "@/event/send";
import { createJob, UnretryableError } from "@/job-core";
import logger from "@/logger";
import { getTestAllMetrics } from "@/metrics/test";
import {
  createNotificationWorkflow,
  type NotificationInput,
} from "@/notification";
import { notificationWorkflowJob } from "@/notification/workflow-job";
import { getProjectNotificationRecipients } from "@/project/members";
import { getArgosBotUserId } from "@/util/argos-bot";

type RegressionBuild = WithGraphModel<
  Build,
  "[compareScreenshotBucket, project.account]"
>;

/**
 * Changes a resolved test needs on each side of its fix before its change
 * rates are compared: with fewer, one or two intentional changes would regress
 * it.
 */
const MIN_CHANGE_RATE_CHANGES = 3;

/** Days before the resolution whose change rate the fix has to improve on. */
const PREVIOUS_PERIOD_DAYS = 30;

/**
 * Days Argos looks for the reference build that brings a fix in. A commit still
 * missing past them most likely never reaches the branch (the head of a pull
 * request merged with a squash), and each check can cost a call to the Git
 * provider.
 */
const LANDING_PERIOD_DAYS = 30;

type ChangedResolution = {
  resolution: TestResolution;
  /**
   * The build's change on the test has a fingerprint reference builds already
   * saw. A change seen once is what an intentional UI change looks like on the
   * main branch.
   */
  recurring: boolean;
};

/** The resolved tests of the build's project on which it captured a change. */
async function getChangedResolutions(
  build: Build,
): Promise<ChangedResolution[]> {
  // Three lookups rather than one statement: joined, the planner walks the
  // build's diffs once per resolved test.
  const changes = await ScreenshotDiff.query()
    .select("testId", "fingerprint")
    .where("buildId", build.id)
    .whereNotNull("testId")
    // Set along with `fileId`, which has an index of its own the planner
    // otherwise intersects with: every diff with a file, in every project.
    .whereNotNull("fingerprint");
  const changedTestIds = [
    ...new Set(changes.flatMap((change) => change.testId ?? [])),
  ];
  if (changedTestIds.length === 0) {
    return [];
  }

  const resolutions = await TestResolution.query()
    .whereIn("testId", changedTestIds)
    .where("status", "resolved");
  if (resolutions.length === 0) {
    return [];
  }

  const resolvedTestIds = new Set(
    resolutions.map((resolution) => resolution.testId),
  );
  const resolvedChanges = changes.flatMap((change) =>
    change.testId && change.fingerprint && resolvedTestIds.has(change.testId)
      ? [[change.testId, change.fingerprint]]
      : [],
  );
  const recurring = await knex<{
    testId: string;
    fingerprint: string;
    value: number;
  }>("test_stats_fingerprints")
    .select("testId")
    .whereIn(["testId", "fingerprint"], resolvedChanges)
    .groupBy("testId", "fingerprint")
    .havingRaw("sum(value) >= 2");
  const recurringTestIds = new Set(recurring.map((row) => row.testId));
  return resolutions.map((resolution) => ({
    resolution,
    recurring: recurringTestIds.has(resolution.testId),
  }));
}

/**
 * How often a resolved test changed since its fix, and in the 30 days before
 * it was resolved, when the fix did not make it change less often. This
 * catches a test whose diffs differ every time, so that none of them recurs.
 */
async function getChangeRateRegression(
  resolution: TestResolution,
): Promise<TestChangeRate | null> {
  if (!resolution.landedAt) {
    return null;
  }
  const resolvedDay = startOfDay(new Date(resolution.resolvedAt));
  // Stats are kept per day, and the day the fix landed mixes builds from
  // before and after it: count from the next one.
  const fixedAt = Math.max(
    new Date(resolution.landedAt).getTime(),
    new Date(resolution.resolvedAt).getTime(),
  );
  const [[since], [previous]] = await Promise.all([
    getTestAllMetrics([resolution.testId], {
      from: addDays(startOfDay(new Date(fixedAt)), 1),
      to: new Date(),
    }),
    getTestAllMetrics([resolution.testId], {
      from: addDays(resolvedDay, -PREVIOUS_PERIOD_DAYS),
      to: resolvedDay,
    }),
  ]);
  invariant(since && previous, "Test metrics come back for each test asked");
  if (
    since.changes < MIN_CHANGE_RATE_CHANGES ||
    previous.changes < MIN_CHANGE_RATE_CHANGES ||
    since.changes * previous.total < previous.changes * since.total
  ) {
    return null;
  }
  return {
    changes: since.changes,
    builds: since.total,
    previousChanges: previous.changes,
    previousBuilds: previous.total,
  };
}

type ComparedBuild = WithGraphModel<Build, "compareScreenshotBucket">;

/**
 * Whether the build ran on `commit` or on one of its descendants: the fix is
 * in. Without a way to tell (no provider, the GitHub light app, a commit the
 * provider does not know), the answer is no, so a build never raises a false
 * alarm.
 */
async function checkBuildContainsCommit(
  project: Project,
  build: ComparedBuild,
  commit: string,
): Promise<boolean> {
  const head = build.compareScreenshotBucket.commit;
  if (head === commit || build.parentCommits?.includes(commit)) {
    return true;
  }
  const gitProvider = gitProviders.find((provider) => provider.detect(project));
  if (!gitProvider) {
    return false;
  }
  try {
    const ctx = await gitProvider.getContext(project);
    if (!ctx) {
      return false;
    }
    const mergeBase = await gitProvider.getMergeBaseCommitSha({
      project,
      ctx,
      base: commit,
      head,
      build,
    });
    return mergeBase === commit;
  } catch (error) {
    // A repository Argos can no longer reach won't answer on a retry either.
    // Anything else (a provider outage) retries the job.
    if (error instanceof UnretryableError) {
      return false;
    }
    throw error;
  }
}

/** Whether a build contains a commit, asking once per build and commit. */
type CommitChecker = (build: ComparedBuild, commit: string) => Promise<boolean>;

function createCommitChecker(project: Project): CommitChecker {
  const results = new Map<string, Promise<boolean>>();
  return (build, commit) => {
    const key = `${build.id}:${commit}`;
    const known = results.get(key);
    if (known) {
      return known;
    }
    const result = checkBuildContainsCommit(project, build, commit);
    results.set(key, result);
    return result;
  };
}

/**
 * Record that the fixes of the tests resolved in a commit reached the reference
 * branch, when this build is the first to contain them.
 */
async function recordLandedFixes(
  build: ComparedBuild,
  containsCommit: CommitChecker,
): Promise<void> {
  const pending = await TestResolution.query()
    .distinct("commit")
    .where({ projectId: build.projectId, status: "resolved" })
    .whereNull("landedAt")
    .where(
      "resolvedAt",
      ">",
      addDays(new Date(), -LANDING_PERIOD_DAYS).toISOString(),
    );
  for (const { commit } of pending) {
    invariant(
      commit,
      "A test resolved without a commit has a landedAt from its resolution",
    );
    if (await containsCommit(build, commit)) {
      await TestResolution.query()
        // Postgres hands `createdAt` back as a Date, despite its type.
        .patch({ landedAt: new Date(build.createdAt).toISOString() })
        .where({ projectId: build.projectId, status: "resolved", commit })
        .whereNull("landedAt");
    }
  }
}

/**
 * The build whose screenshots the build's diffs compare with: on a reference
 * branch, the previous reference build.
 */
async function getBaseBuild(build: Build): Promise<ComparedBuild | null> {
  if (!build.baseScreenshotBucketId) {
    return null;
  }
  const baseBuild = await Build.query()
    .findOne({ compareScreenshotBucketId: build.baseScreenshotBucketId })
    .withGraphFetched("compareScreenshotBucket");
  return baseBuild ?? null;
}

/**
 * Whether both sides of the build's diffs contain a resolution's fix. The first
 * build with the fix compares it with a baseline from before: a flaky test
 * changing back to its stable state there shows one of its recurring changes,
 * though the fix holds.
 */
type FixChecker = (resolution: TestResolution) => Promise<boolean>;

function createFixChecker(
  builds: ComparedBuild[],
  containsCommit: CommitChecker,
): FixChecker {
  return async (resolution) => {
    const { commit } = resolution;
    if (!commit) {
      const resolvedAt = new Date(resolution.resolvedAt);
      return builds.every((build) => new Date(build.createdAt) > resolvedAt);
    }
    for (const build of builds) {
      if (!(await containsCommit(build, commit))) {
        return false;
      }
    }
    return true;
  };
}

/**
 * The email telling the followers of a test it regressed, or null when none of
 * them can receive it.
 */
async function getRegressionNotification(input: {
  test: Test;
  resolution: TestResolution;
  build: RegressionBuild;
  changeRate: TestChangeRate | null;
}): Promise<NotificationInput<"test_regressed"> | null> {
  const { test, resolution, build, changeRate } = input;
  const { project } = build;
  const subscribedUserIds = await getTestSubscribedUserIds(test.id);
  const recipients = await getProjectNotificationRecipients({
    project,
    userIds: subscribedUserIds,
  });
  if (recipients.length === 0) {
    return null;
  }
  return {
    type: "test_regressed",
    data: {
      accountSlug: project.account.slug,
      projectName: project.name,
      testName: test.name,
      testUrl: getTestUrl({
        accountSlug: project.account.slug,
        projectName: project.name,
        testId: test.id,
      }),
      buildNumber: build.number,
      buildName: build.name,
      commit: resolution.commit,
      pullRequestNumber: resolution.pullRequestNumber,
      changeRate,
    },
    recipients,
  };
}

/**
 * Mark a resolution as regressed, unless it changed since it was read (resolved
 * again, unresolved, or regressed by a concurrent build). The email, the
 * `test.regressed` event and the automation runs are written in the same
 * transaction: a retry finds the test already regressed and skips it, so
 * anything written after would be lost with the attempt that failed. Returns
 * null when the resolution changed, else what to send.
 */
async function markRegressed(input: {
  resolution: TestResolution;
  test: Test;
  build: RegressionBuild;
  changeRate: TestChangeRate | null;
  notification: NotificationInput<"test_regressed"> | null;
}): Promise<{
  workflow: NotificationWorkflow | null;
  deliveries: WebhookDelivery[];
  actionRuns: AutomationActionRun[];
} | null> {
  const { resolution, test, build, changeRate, notification } = input;
  const regressed = {
    status: "regressed" as const,
    regressedAt: new Date().toISOString(),
    regressedBuildId: build.id,
  };
  const message: AutomationMessage = {
    event: "test.regressed",
    payload: {
      build,
      compareScreenshotBucket: build.compareScreenshotBucket,
      test,
      testResolution: resolution.$clone().$set(regressed),
      changeRate,
    },
  };
  const [botUserId, event, automationRuns] = await Promise.all([
    getArgosBotUserId(),
    prepareProjectEvent(getProjectEventMessage(message)),
    planAutomationRuns({ projectId: resolution.projectId, message }),
  ]);
  return transaction(async (trx) => {
    const updated = await TestResolution.query(trx).patch(regressed).where({
      id: resolution.id,
      status: "resolved",
      resolvedAt: resolution.resolvedAt,
    });
    if (updated === 0) {
      return null;
    }
    const [workflow] = await Promise.all([
      notification ? createNotificationWorkflow(notification, trx) : null,
      recordAuditTrail({
        trx,
        actor: { type: "argos", user: { id: botUserId } },
        action: "test.regressed",
        accountId: build.project.accountId,
        projectId: resolution.projectId,
        testId: resolution.testId,
        buildId: build.id,
        data: changeRate ? { changeRate } : null,
      }),
    ]);
    // Before the event, whose lock every event insert waits on: under it,
    // only one statement sets the event on them.
    const { runIds, actionRuns } = await insertAutomationRuns(automationRuns, {
      projectEventId: null,
      trx,
    });
    const { event: projectEvent, deliveries } = await insertProjectEvent(
      event,
      trx,
    );
    await setAutomationRunsEvent({
      runIds,
      projectEventId: projectEvent.id,
      trx,
    });
    return { workflow, deliveries, actionRuns };
  });
}

/**
 * Mark as regressed the resolved tests a reference build caught flaking again,
 * and tell the people following them.
 */
export async function detectTestRegressions(buildId: string): Promise<void> {
  const build = await Build.query()
    .findById(buildId)
    .withGraphFetched("[compareScreenshotBucket, project.account]")
    .throwIfNotFound();
  // Only reference builds feed flakiness: a pull request's changes are what it
  // is meant to change.
  if (build.type !== "reference") {
    return;
  }

  // Most projects never resolve a test: one index probe and they are done.
  const anyResolved = await TestResolution.query()
    .select("id")
    .where({ projectId: build.projectId, status: "resolved" })
    .first();
  if (!anyResolved) {
    return;
  }

  const containsCommit = createCommitChecker(build.project);
  await recordLandedFixes(build, containsCommit);

  const changed = await getChangedResolutions(build);
  if (changed.length === 0) {
    return;
  }
  const baseBuild = await getBaseBuild(build);
  if (!baseBuild) {
    return;
  }
  const containsFix = createFixChecker([build, baseBuild], containsCommit);

  for (const { resolution, recurring } of changed) {
    if (!(await containsFix(resolution))) {
      continue;
    }

    const changeRate = recurring
      ? null
      : await getChangeRateRegression(resolution);
    if (!recurring && !changeRate) {
      continue;
    }

    const test = await Test.query()
      .findById(resolution.testId)
      .throwIfNotFound();
    const notification = await getRegressionNotification({
      test,
      resolution,
      build,
      changeRate,
    });
    const regression = await markRegressed({
      resolution,
      test,
      build,
      changeRate,
      notification,
    });
    if (!regression) {
      continue;
    }
    logger.info(
      {
        buildId: build.id,
        testId: resolution.testId,
        reason: changeRate ? "changeRate" : "recurringChange",
      },
      "Test regressed",
    );
    await Promise.all([
      regression.workflow
        ? notificationWorkflowJob.push(regression.workflow.id)
        : null,
      pushWebhookDeliveries(regression.deliveries),
      regression.actionRuns.length > 0
        ? automationJob.push(...regression.actionRuns.map((run) => run.id))
        : null,
    ]);
  }
}

export const testRegressionJob = createJob<string>("testRegression", {
  perform: async (buildId) => {
    await Sentry.startSpan(
      {
        name: "detectTestRegressions",
        attributes: { "argos.build.id": buildId },
      },
      () => detectTestRegressions(buildId),
    );
  },
});
