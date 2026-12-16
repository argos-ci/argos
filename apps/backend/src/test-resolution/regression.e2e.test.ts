import { createLinearAutomationGraph } from "@argos/schemas/automation-graph";
import { addDays, startOfDay } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import { pMemoizeClear } from "p-memoize";
import { test as base, describe, expect, vi } from "vitest";

import { getAutomationMessage } from "@/automation/actions/message";
import { job as automationJob } from "@/automation/job";
import { knex } from "@/database";
import {
  AutomationActionRun,
  AutomationRun,
  AuditTrail,
  NotificationWorkflow,
  NotificationWorkflowRecipient,
  ProjectEvent,
  TestResolution,
  WebhookDelivery,
  type Project,
  type Test,
  type User,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { getArgosBotUserId } from "@/util/argos-bot";
import { formatTestId } from "@/util/test-id";

import { detectTestRegressions } from "./regression";
import { resolveTest } from "./resolve";

const FINGERPRINT = "flaky-fingerprint";
const FIX_COMMIT = "f".repeat(40);

const test = base.extend<{
  user: User;
  project: Project;
  test: Test;
}>({
  user: async ({}, use) => {
    await setupDatabase();
    pMemoizeClear(getArgosBotUserId);
    await factory.User.create({
      email: "argos-bot@no-reply.argos-ci.com",
      type: "bot",
    });
    const user = await factory.User.create();
    await factory.UserAccount.create({ userId: user.id });
    await use(user);
  },
  project: async ({ user }, use) => {
    const account = await factory.TeamAccount.create({ slug: "acme" });
    invariant(account.teamId);
    await factory.TeamUser.create({
      teamId: account.teamId,
      userId: user.id,
      userLevel: "owner",
    });
    await use(
      await factory.Project.create({ accountId: account.id, name: "web" }),
    );
  },
  test: async ({ project }, use) => {
    await use(
      await factory.Test.create({ projectId: project.id, name: "Header" }),
    );
  },
});

type BuildCommits = {
  commit?: string | undefined;
  parentCommits?: string[] | null | undefined;
  createdAt?: string | undefined;
};

async function createReferenceBuild(
  input: BuildCommits & { project: Project; type?: "reference" | "check" },
  baseScreenshotBucketId: string | null,
) {
  const bucket = await factory.ScreenshotBucket.create({
    projectId: input.project.id,
    ...(input.commit ? { commit: input.commit } : {}),
  });
  return factory.Build.create({
    projectId: input.project.id,
    compareScreenshotBucketId: bucket.id,
    baseScreenshotBucketId,
    type: input.type ?? "reference",
    parentCommits: input.parentCommits ?? null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  });
}

/**
 * A reference build that captured a change on `test`, seen `occurrences` times
 * on reference builds so far (this one included). It compares with `base`, the
 * previous reference build, which by default ran on the same commits.
 */
async function createChangedBuild(
  input: BuildCommits & {
    project: Project;
    test: Test;
    occurrences: number;
    type?: "reference" | "check";
    base?: BuildCommits;
  },
) {
  const baseBuild = await createReferenceBuild(
    {
      project: input.project,
      ...(input.base ?? {
        commit: input.commit,
        parentCommits: input.parentCommits,
        createdAt: input.createdAt,
      }),
    },
    null,
  );
  const build = await createReferenceBuild(
    input,
    baseBuild.compareScreenshotBucketId,
  );
  const file = await factory.File.create({ type: "screenshotDiff" });
  await factory.ScreenshotDiff.create({
    buildId: build.id,
    testId: input.test.id,
    fileId: file.id,
    fingerprint: FINGERPRINT,
    score: 0.1,
  });
  await knex("test_stats_fingerprints").insert({
    testId: input.test.id,
    fingerprint: FINGERPRINT,
    date: new Date(),
    value: input.occurrences,
  });
  return build;
}

/**
 * What the reference builds of a day `daysAgo` saw of `test`: `builds` captured
 * it, `changes` of them with a change, each with a diff of its own.
 */
async function seedDailyStats(input: {
  test: Test;
  daysAgo: number;
  builds: number;
  changes: number;
}) {
  const date = startOfDay(addDays(new Date(), -input.daysAgo));
  await knex("test_stats_builds").insert({
    testId: input.test.id,
    date,
    value: input.builds,
  });
  for (let i = 0; i < input.changes; i++) {
    await knex("test_stats_fingerprints").insert({
      testId: input.test.id,
      fingerprint: `one-off-${input.daysAgo}-${i}`,
      date,
      value: 1,
    });
  }
}

/** Resolve `test` as if it was `daysAgo`. */
async function resolveDaysAgo(input: {
  test: Test;
  user: User;
  daysAgo: number;
  commit?: string;
}) {
  const resolution = await resolveTest({
    test: input.test,
    userId: input.user.id,
    actor: { type: "session", user: input.user },
    commit: input.commit ?? null,
    pullRequest: null,
  });
  const resolvedAt = addDays(new Date(), -input.daysAgo).toISOString();
  await resolution.$query().patch({
    resolvedAt,
    landedAt: input.commit ? null : resolvedAt,
  });
}

async function getStatus(test: Test) {
  const resolution = await TestResolution.query().findOne({ testId: test.id });
  return resolution?.status ?? null;
}

describe("detectTestRegressions", () => {
  test("regresses a test resolved from now on and notifies its followers", async ({
    user,
    project,
    test,
  }) => {
    const webhook = await factory.Webhook.create({
      accountId: project.accountId,
      events: ["test.regressed"],
    });
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const build = await createChangedBuild({ project, test, occurrences: 2 });

    await detectTestRegressions(build.id);

    const resolution = await TestResolution.query().findOne({
      testId: test.id,
    });
    expect(resolution).toMatchObject({
      status: "regressed",
      regressedBuildId: build.id,
    });
    const trails = await AuditTrail.query()
      .where({ testId: test.id })
      .orderBy("id");
    expect(trails.map((trail) => trail.action)).toEqual([
      "test.resolved",
      "test.regressed",
    ]);
    expect(trails[1]?.buildId).toBe(build.id);
    const workflow = await NotificationWorkflow.query().findOne({
      type: "test_regressed",
    });
    expect(workflow?.data).toMatchObject({
      projectName: "web",
      testName: "Header",
      buildNumber: build.number,
    });
    invariant(workflow);
    const recipients = await NotificationWorkflowRecipient.query().where({
      workflowId: workflow.id,
    });
    expect(recipients.map((recipient) => recipient.userId)).toEqual([user.id]);

    const event = await ProjectEvent.query().findOne({
      projectId: project.id,
      name: "test.regressed",
    });
    invariant(event);
    expect(event.data).toMatchObject({
      test: {
        id: formatTestId({ projectName: "web", testId: test.id }),
        name: "Header",
      },
      resolution: {
        status: "regressed",
        regressedBuild: { number: build.number },
      },
      build: { id: build.id, number: build.number },
      changeRate: null,
    });
    const deliveries = await WebhookDelivery.query().where({
      eventId: event.id,
    });
    expect(deliveries.map((delivery) => delivery.webhookId)).toEqual([
      webhook.id,
    ]);
  });

  test("runs the rules of Visual Test Regressed whose conditions match", async ({
    user,
    project,
    test,
  }) => {
    const push = vi.spyOn(automationJob, "push").mockResolvedValue();
    const webhook = await factory.DiscordWebhook.create({
      accountId: project.accountId,
    });
    const createRule = (testName: string) =>
      factory.AutomationRule.create({
        projectId: project.id,
        graph: createLinearAutomationGraph({
          events: ["test.regressed"],
          conditions: [{ type: "test-name", value: testName }],
          actions: [
            {
              action: "sendDiscordMessage",
              actionPayload: { webhookId: webhook.id },
            },
          ],
        }),
      });
    const [matching] = await Promise.all([
      createRule("Head*"),
      createRule("Footer"),
    ]);
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const build = await createChangedBuild({ project, test, occurrences: 2 });

    await detectTestRegressions(build.id);

    const [resolution, event, runs] = await Promise.all([
      TestResolution.query().findOne({ testId: test.id }),
      ProjectEvent.query().findOne({ name: "test.regressed" }),
      AutomationRun.query(),
    ]);
    invariant(resolution && event, "The test didn't regress");
    expect(runs).toMatchObject([
      {
        automationRuleId: matching.id,
        event: "test.regressed",
        buildId: build.id,
        testResolutionId: resolution.id,
        projectEventId: event.id,
      },
    ]);
    const actionRuns = await AutomationActionRun.query();
    expect(push.mock.calls).toEqual([actionRuns.map((run) => run.id)]);
    invariant(actionRuns[0], "No action ran");
    const message = await getAutomationMessage(actionRuns[0]);
    expect(message).toMatchObject({
      event: "test.regressed",
      payload: {
        build: { id: build.id },
        test: { id: test.id, name: "Header" },
        testResolution: { id: resolution.id, status: "regressed" },
        changeRate: null,
      },
    });
    push.mockRestore();
  });

  test("regresses once when two builds see the same change", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const first = await createChangedBuild({ project, test, occurrences: 2 });
    const second = await createChangedBuild({ project, test, occurrences: 1 });

    await Promise.all([
      detectTestRegressions(first.id),
      detectTestRegressions(second.id),
    ]);

    await expect(
      NotificationWorkflow.query()
        .where({ type: "test_regressed" })
        .resultSize(),
    ).resolves.toBe(1);
    await expect(
      ProjectEvent.query().where({ name: "test.regressed" }).resultSize(),
    ).resolves.toBe(1);
  });

  test("ignores a change seen for the first time", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const build = await createChangedBuild({ project, test, occurrences: 1 });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  test("ignores a build created before the resolution", async ({
    user,
    project,
    test,
  }) => {
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  test("ignores a build that is not a reference build", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      type: "check",
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  test("regresses a test resolved in a commit from the build after the one bringing it in", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: FIX_COMMIT,
      pullRequest: null,
    });
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      parentCommits: [FIX_COMMIT],
      base: { commit: FIX_COMMIT },
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("regressed");
  });

  test("keeps a test resolved on the build bringing its fix in", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: FIX_COMMIT,
      pullRequest: null,
    });
    // Its baseline caught the test flaking: changing back to the stable state
    // shows one of its recurring changes.
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      commit: FIX_COMMIT,
      base: { commit: "0".repeat(40) },
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  test("keeps a test resolved from now on when the build compares with one from before", async ({
    user,
    project,
    test,
  }) => {
    const before = new Date(Date.now() - 60_000).toISOString();
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: null,
      pullRequest: null,
    });
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      base: { createdAt: before },
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  test("regresses a test resolved in a commit the build descends from", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: FIX_COMMIT,
      pullRequest: null,
    });
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      parentCommits: ["1".repeat(40), FIX_COMMIT],
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("regressed");
  });

  test("keeps a test resolved in a commit the build does not contain", async ({
    user,
    project,
    test,
  }) => {
    await resolveTest({
      test,
      userId: user.id,
      actor: { type: "session", user },
      commit: FIX_COMMIT,
      pullRequest: null,
    });
    const build = await createChangedBuild({
      project,
      test,
      occurrences: 2,
      parentCommits: ["1".repeat(40), "2".repeat(40)],
    });

    await detectTestRegressions(build.id);

    expect(await getStatus(test)).toBe("resolved");
  });

  describe("on a test whose diffs differ every time", () => {
    test("regresses it when it changes as often as before its fix", async ({
      user,
      project,
      test,
    }) => {
      await resolveDaysAgo({ test, user, daysAgo: 10 });
      await seedDailyStats({ test, daysAgo: 20, builds: 10, changes: 3 });
      await seedDailyStats({ test, daysAgo: 5, builds: 5, changes: 2 });
      await seedDailyStats({ test, daysAgo: 0, builds: 1, changes: 0 });
      const build = await createChangedBuild({ project, test, occurrences: 1 });

      await detectTestRegressions(build.id);

      expect(await getStatus(test)).toBe("regressed");
      const changeRate = {
        changes: 3,
        builds: 6,
        previousChanges: 3,
        previousBuilds: 10,
      };
      const trail = await AuditTrail.query().findOne({
        testId: test.id,
        action: "test.regressed",
      });
      expect(trail?.data).toEqual({ changeRate });
      const workflow = await NotificationWorkflow.query().findOne({
        type: "test_regressed",
      });
      expect(workflow?.data).toMatchObject({ changeRate });
      const event = await ProjectEvent.query().findOne({
        name: "test.regressed",
      });
      expect(event?.data).toMatchObject({ changeRate });
    });

    test("keeps it resolved when it changes less often since its fix", async ({
      user,
      project,
      test,
    }) => {
      await resolveDaysAgo({ test, user, daysAgo: 10 });
      await seedDailyStats({ test, daysAgo: 20, builds: 10, changes: 5 });
      await seedDailyStats({ test, daysAgo: 5, builds: 20, changes: 2 });
      await seedDailyStats({ test, daysAgo: 0, builds: 1, changes: 0 });
      const build = await createChangedBuild({ project, test, occurrences: 1 });

      await detectTestRegressions(build.id);

      expect(await getStatus(test)).toBe("resolved");
    });

    test("needs three changes since its fix", async ({
      user,
      project,
      test,
    }) => {
      await resolveDaysAgo({ test, user, daysAgo: 10 });
      await seedDailyStats({ test, daysAgo: 20, builds: 10, changes: 3 });
      await seedDailyStats({ test, daysAgo: 5, builds: 1, changes: 1 });
      await seedDailyStats({ test, daysAgo: 0, builds: 1, changes: 0 });
      const build = await createChangedBuild({ project, test, occurrences: 1 });

      await detectTestRegressions(build.id);

      expect(await getStatus(test)).toBe("resolved");
    });

    test("counts from the day after the fix reached the branch", async ({
      user,
      project,
      test,
    }) => {
      await resolveDaysAgo({ test, user, daysAgo: 10, commit: FIX_COMMIT });
      await seedDailyStats({ test, daysAgo: 20, builds: 10, changes: 3 });
      // The builds still running without the fix.
      await seedDailyStats({ test, daysAgo: 8, builds: 4, changes: 4 });
      await seedDailyStats({ test, daysAgo: 0, builds: 1, changes: 0 });
      const build = await createChangedBuild({
        project,
        test,
        occurrences: 1,
        commit: FIX_COMMIT,
      });

      await detectTestRegressions(build.id);

      const resolution = await TestResolution.query().findOne({
        testId: test.id,
      });
      invariant(resolution?.landedAt);
      expect(resolution.status).toBe("resolved");
      expect(new Date(resolution.landedAt)).toEqual(new Date(build.createdAt));
    });
  });
});
