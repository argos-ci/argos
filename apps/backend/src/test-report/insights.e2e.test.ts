import { invariant } from "@argos/util/invariant";
import { test as base, describe, expect } from "vitest";

import type { Project, TestRun } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { getTestInsights } from "./insights";
import { createAnalyzedTestRun } from "./testing";

const MINUTE = 60_000;

/** The 31st: the month starts a day before the 30 days the insights cover. */
const NOW = new Date("2026-10-31T12:00:00.000Z");

const test = base.extend<{ project: Project }>({
  project: async ({}, use) => {
    await setupDatabase();
    await use(await factory.Project.create());
  },
});

function createRun(values: Parameters<typeof createAnalyzedTestRun>[0]) {
  return createAnalyzedTestRun({
    createdAt: "2026-10-30T10:00:00.000Z",
    ...values,
  });
}

function getSuites(project: Project, timeZone = "UTC") {
  return getTestInsights({ projectId: project.id, timeZone, now: NOW });
}

async function getSuite(project: Project, timeZone?: string) {
  const [suite, ...others] = await getSuites(project, timeZone);
  invariant(suite && others.length === 0, "Expected runs of a single suite");
  return suite;
}

describe("getTestInsights", () => {
  test("returns no suite without test runs", async ({ project }) => {
    await createRun({
      projectId: (await factory.Project.create()).id,
      durationMs: MINUTE,
    });
    expect(await getSuites(project)).toEqual([]);
  });

  test("measures runs that ran their whole suite, and counts the others", async ({
    project,
  }) => {
    const projectId = project.id;
    await createRun({ projectId, durationMs: 4 * MINUTE });
    const last = await createRun({
      projectId,
      durationMs: 6 * MINUTE,
      fastestShardMs: 2 * MINUTE,
      createdAt: "2026-10-30T11:00:00.000Z",
      counts: {
        passedCount: 7,
        failedCount: 1,
        flakyCount: 2,
        skippedCount: 5,
      },
    });
    await createRun({ projectId, durationMs: MINUTE, unrunTestCount: 12 });
    await createRun({ projectId, durationMs: MINUTE, duplicateTestCount: 1 });
    await createRun({ projectId, durationMs: MINUTE, balancing: "mixed" });
    await factory.TestRun.create({
      projectId,
      createdAt: "2026-10-30T10:00:00.000Z",
    });
    const suite = await getSuite(project);
    expect(suite).toMatchObject({
      runCount: 6,
      medianDurationMs: 5 * MINUTE,
      testCount: 10,
      flakyTestCount: 2,
    });
    expect(suite.days.at(-2)).toMatchObject({
      date: new Date("2026-10-30T00:00:00.000Z"),
      runCount: 6,
      durationMs: 5 * MINUTE,
    });
    expect(suite.shardedRuns).toHaveLength(2);
    expect(suite.shardedRuns.at(-1)).toMatchObject({
      id: last.id,
      fastestShardMs: 2 * MINUTE,
      slowestShardMs: 6 * MINUTE,
      balanced: false,
    });
  });

  test("tells what balancing saved from what it would save", async ({
    project,
  }) => {
    const projectId = project.id;
    const balanced = { projectId, name: "e2e", balancing: "on" as const };
    await createRun({
      ...balanced,
      durationMs: 4 * MINUTE,
      balancingSavingMs: 2 * MINUTE,
    });
    await createRun({
      ...balanced,
      durationMs: 4 * MINUTE,
      balancingSavingMs: MINUTE,
      createdAt: "2026-10-01T10:00:00.000Z",
    });
    await createRun({
      ...balanced,
      durationMs: 4 * MINUTE,
      balancingSavingMs: 10 * MINUTE,
      createdAt: "2026-09-30T10:00:00.000Z",
    });
    await createRun({
      projectId,
      name: "unit",
      durationMs: 10 * MINUTE,
      balancingSavingMs: 3 * MINUTE,
    });

    const [e2e, unit] = await getSuites(project);
    expect(e2e).toMatchObject({
      name: "e2e",
      runCount: 1,
      medianDurationMs: 4 * MINUTE,
      balanced: true,
      // October 1 is in the month, and before the 30 days.
      savedThisMonthMs: 3 * MINUTE,
      potentialSavingRunCount: 0,
    });
    expect(e2e?.days.at(-2)).toMatchObject({
      durationMs: 4 * MINUTE,
      durationWithoutBalancingMs: 6 * MINUTE,
      durationWithBalancingMs: 4 * MINUTE,
    });
    expect(unit).toMatchObject({
      name: "unit",
      runCount: 1,
      medianDurationMs: 10 * MINUTE,
      balanced: false,
      savedThisMonthMs: 0,
      potentialSavingMs: 3 * MINUTE,
      potentialSavingRunCount: 1,
    });
    expect(unit?.days.at(-2)).toMatchObject({
      durationMs: 10 * MINUTE,
      durationWithoutBalancingMs: 10 * MINUTE,
      durationWithBalancingMs: 7 * MINUTE,
    });
  });

  test("compares balanced runs with themselves and with those before", async ({
    project,
  }) => {
    const projectId = project.id;
    const before = { projectId, createdAt: "2026-10-28T10:00:00.000Z" };
    await createRun({ ...before, durationMs: 9 * MINUTE });
    await createRun({ ...before, durationMs: 7 * MINUTE });
    await createRun({ ...before, durationMs: MINUTE, unrunTestCount: 12 });
    const balanced = { projectId, balancing: "on" as const };
    await createRun({
      ...balanced,
      durationMs: 5 * MINUTE,
      balancingSavingMs: 4 * MINUTE,
      createdAt: "2026-10-29T10:00:00.000Z",
    });
    const last = await createRun({
      ...balanced,
      durationMs: 3 * MINUTE,
      balancingSavingMs: 2 * MINUTE,
      createdAt: "2026-10-31T10:00:00.000Z",
    });
    // A branch that doesn't balance yet says nothing about the runs before.
    await createRun({ projectId, durationMs: 30 * MINUTE });

    const suite = await getSuite(project);
    expect(suite).toMatchObject({
      balancedSince: new Date("2026-10-29T10:00:00.000Z"),
      balancedRuns: {
        count: 2,
        durationMs: 4 * MINUTE,
        durationWithoutBalancingMs: 7 * MINUTE,
      },
      runsBeforeBalancing: { count: 2, durationMs: 8 * MINUTE },
    });
    expect(suite.shardedRuns.at(-1)).toMatchObject({
      id: last.id,
      slowestShardMs: 3 * MINUTE,
      durationWithoutBalancingMs: 5 * MINUTE,
    });
  });

  test("tells what balancing saves from what it saved each run", async ({
    project,
  }) => {
    // Without balancing, 11, 8 and 15 minutes: their median, 11, is less than
    // that of the durations, 12, while two runs in three saved a minute.
    for (const [duration, saving] of [
      [10, 1],
      [12, -4],
      [14, 1],
    ] as const) {
      await createRun({
        projectId: project.id,
        balancing: "on",
        durationMs: duration * MINUTE,
        balancingSavingMs: saving * MINUTE,
      });
    }

    const expected = {
      durationMs: 12 * MINUTE,
      durationWithoutBalancingMs: 13 * MINUTE,
    };
    const suite = await getSuite(project);
    expect(suite.balancedRuns).toMatchObject(expected);
    expect(suite.days.at(-2)).toMatchObject(expected);
  });

  test("splits the tests of a median run between its shards", async ({
    project,
  }) => {
    const createSplitRun = (
      values: Pick<Partial<TestRun>, "balancing" | "shardTotal" | "createdAt">,
      splits: [balancedMs: number, unbalancedMs: number][],
    ) =>
      createRun({
        projectId: project.id,
        durationMs: MINUTE,
        ...values,
        shardSplits: splits.map(([balancedMs, unbalancedMs]) => ({
          balancedMs,
          unbalancedMs,
        })),
      });
    const balancing = "on" as const;
    await createSplitRun({ balancing }, [
      [50, 80],
      [52, 22],
    ]);
    await createSplitRun({ balancing }, [
      [54, 84],
      [56, 26],
    ]);
    // Cut in three, before the suite went down to two shards.
    await createSplitRun(
      { balancing, shardTotal: 3, createdAt: "2026-10-29T10:00:00.000Z" },
      [
        [10, 10],
        [10, 10],
        [10, 10],
      ],
    );
    await createSplitRun({}, [
      [40, 70],
      [40, 10],
    ]);

    const suite = await getSuite(project);
    expect(suite.balancedRuns?.shards).toEqual([
      { balancedMs: 52, unbalancedMs: 82 },
      { balancedMs: 54, unbalancedMs: 24 },
    ]);
    expect(suite.unbalancedRuns?.shards).toEqual([
      { balancedMs: 40, unbalancedMs: 70 },
      { balancedMs: 40, unbalancedMs: 10 },
    ]);
  });

  test("has no runs before when a suite balanced before the period", async ({
    project,
  }) => {
    const projectId = project.id;
    await createRun({
      projectId,
      durationMs: 4 * MINUTE,
      balancing: "on",
      createdAt: "2026-08-20T10:00:00.000Z",
    });
    await createRun({ projectId, durationMs: 9 * MINUTE });
    expect(await getSuite(project)).toMatchObject({
      balanced: false,
      balancedSince: new Date("2026-08-20T10:00:00.000Z"),
      balancedRuns: null,
      runsBeforeBalancing: null,
    });
  });

  test("keeps the figures of a suite apart from the others", async ({
    project,
  }) => {
    const projectId = project.id;
    await createRun({
      projectId,
      name: "e2e",
      durationMs: 6 * MINUTE,
      counts: { passedCount: 9, flakyCount: 1 },
    });
    // More runs than are compared: they don't push out those of e2e.
    for (let index = 0; index < 31; index++) {
      await createRun({
        projectId,
        name: "unit",
        durationMs: MINUTE,
        createdAt: new Date(NOW.getTime() - index * MINUTE).toISOString(),
        counts: { passedCount: 2 },
      });
    }
    const [unit, e2e] = await getSuites(project);
    expect(unit).toMatchObject({ name: "unit", runCount: 31, testCount: 62 });
    expect(unit?.shardedRuns).toHaveLength(30);
    expect(e2e).toMatchObject({
      name: "e2e",
      runCount: 1,
      testCount: 10,
      flakyTestCount: 1,
      medianDurationMs: 6 * MINUTE,
    });
    expect(e2e?.shardedRuns).toHaveLength(1);
    expect(e2e?.days).toHaveLength(30);
    expect(e2e?.days.at(-1)).toMatchObject({ runCount: 0, durationMs: null });
  });

  test("cuts days in the time zone it is asked for", async ({ project }) => {
    await createRun({
      projectId: project.id,
      durationMs: MINUTE,
      createdAt: "2026-10-30T23:30:00.000Z",
    });
    const suite = await getSuite(project, "Europe/Paris");
    expect(suite.days).toHaveLength(30);
    expect(suite.days.at(-1)).toMatchObject({
      // Midnight in Paris, after the clocks went back on October 25.
      date: new Date("2026-10-30T23:00:00.000Z"),
      runCount: 1,
    });
    expect(suite.days[0]?.date).toEqual(new Date("2026-10-01T22:00:00.000Z"));
  });
});
