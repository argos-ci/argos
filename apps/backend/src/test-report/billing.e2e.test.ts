import { addHours } from "@argos/util/date";
import { afterEach, test as base, describe, expect } from "vitest";

import config from "@/config";
import { knex } from "@/database";
import { TestRun, type Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { countBillableTestRun, getBillableTestMinutes } from "./billing";
import { deleteTestRunRows } from "./purge";
import { createAnalyzedTestRun } from "./testing";

const BILLING_START = new Date("2027-02-01T00:00:00.000Z");
const RAN_AT = new Date("2027-02-01T01:00:00.000Z");

/** A share of the time the run takes without balancing. Null when unknown. */
type Gain = number | null;

type RunValues = Partial<Parameters<typeof createAnalyzedTestRun>[0]>;

/** The figures of a run that takes 10 seconds without balancing. */
function getGainValues(gain: Gain) {
  return gain === null
    ? { durationMs: 10_000, balancingSavingMs: null }
    : {
        durationMs: Math.round(10_000 * (1 - gain)),
        balancingSavingMs: Math.round(10_000 * gain),
      };
}

function createBalancedRun(
  project: Project,
  gain: Gain,
  values: RunValues = {},
) {
  return createAnalyzedTestRun({
    projectId: project.id,
    balancing: "on",
    createdAt: RAN_AT.toISOString(),
    ...getGainValues(gain),
    ...values,
  });
}

/** Runs from before billing started, an hour apart, the oldest first. */
async function createEarlierRuns(
  project: Project,
  gains: Gain[],
  values: RunValues = {},
) {
  await Promise.all(
    gains.map((gain, index) =>
      createBalancedRun(project, gain, {
        createdAt: addHours(BILLING_START, index - gains.length).toISOString(),
        ...values,
      }),
    ),
  );
}

function repeat(gain: Gain, count: number): Gain[] {
  return Array.from({ length: count }, () => gain);
}

/** Count a run, as its analysis does, and read its verdict. */
async function count(testRun: TestRun) {
  await countBillableTestRun(
    await testRun.$query(),
    await testRun.$relatedQuery("shards"),
  );
  const { billingVerdict } = await testRun.$query();
  return billingVerdict;
}

function getUsage() {
  return knex("billable_test_run_usage").select(
    "testRunId",
    "suite",
    "ranAt",
    "testDurationMs",
  );
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      config.set("testReports.billingStartDate", BILLING_START.toISOString());
      await use(await factory.Project.create());
    },
    { auto: true },
  ],
});

afterEach(() => {
  config.set("testReports.billingStartDate", "");
});

describe("countBillableTestRun", () => {
  test.for<{ name: string; earlier: Gain[]; gain: Gain; verdict: string }>([
    {
      name: "the 9th balanced run",
      earlier: repeat(0.5, 8),
      gain: 0.5,
      verdict: "first_runs",
    },
    {
      name: "the 10th balanced run",
      earlier: repeat(0.5, 9),
      gain: 0.5,
      verdict: "first_runs",
    },
    {
      name: "the 11th balanced run",
      earlier: repeat(0.5, 10),
      gain: 0.5,
      verdict: "billable",
    },
    {
      name: "a median of 25%",
      earlier: repeat(0.25, 10),
      gain: 0.25,
      verdict: "billable",
    },
    {
      name: "a median just under 25%",
      earlier: repeat(0.2499, 10),
      gain: 0.2499,
      verdict: "low_gain",
    },
    {
      name: "a run that brings the median to 25%",
      earlier: [...repeat(0.1, 5), ...repeat(0.5, 5)],
      gain: 0.25,
      verdict: "billable",
    },
    {
      name: "a run that brings the median under 25%",
      earlier: [...repeat(0.1, 5), ...repeat(0.5, 5)],
      gain: 0.24,
      verdict: "low_gain",
    },
    {
      name: "a suite that gained nothing before its last 30 runs",
      earlier: [...repeat(0, 40), ...repeat(0.5, 29)],
      gain: 0.5,
      verdict: "billable",
    },
    {
      name: "a suite most runs of which have no estimate",
      earlier: [...repeat(null, 9), 0.5],
      gain: null,
      verdict: "billable",
    },
    {
      name: "a suite without any estimate",
      earlier: repeat(null, 10),
      gain: null,
      verdict: "low_gain",
    },
  ])("$name is $verdict", async ({ earlier, gain, verdict }, { project }) => {
    await createEarlierRuns(project, earlier);
    const testRun = await createBalancedRun(project, gain);

    await expect(count(testRun)).resolves.toBe(verdict);
    await expect(getUsage()).resolves.toHaveLength(
      verdict === "billable" ? 1 : 0,
    );
  });

  test.for(["off", "mixed"] as const)(
    "a run whose balancing is %s is free",
    async (balancing, { project }) => {
      await createEarlierRuns(project, repeat(0.5, 10));
      const testRun = await createBalancedRun(project, 0.5, { balancing });

      await expect(count(testRun)).resolves.toBe("not_balanced");
      await expect(getUsage()).resolves.toEqual([]);
    },
  );

  test("only the balanced runs of its suite that started before use up its free ones", async ({
    project,
  }) => {
    const otherProject = await factory.Project.create();
    await Promise.all([
      createEarlierRuns(project, repeat(0.5, 10), { name: "other" }),
      createEarlierRuns(project, repeat(0.5, 10), { balancing: "off" }),
      createEarlierRuns(otherProject, repeat(0.5, 10)),
      createEarlierRuns(project, repeat(0.5, 10), {
        createdAt: addHours(RAN_AT, 1).toISOString(),
      }),
    ]);

    await expect(count(await createBalancedRun(project, 0.5))).resolves.toBe(
      "first_runs",
    );
  });

  test("a run that started before billing is not judged", async ({
    project,
  }) => {
    await createEarlierRuns(project, repeat(0.5, 10));
    const [before, after] = await Promise.all([
      createBalancedRun(project, 0.5, {
        createdAt: addHours(BILLING_START, -1).toISOString(),
      }),
      createBalancedRun(project, 0.5),
    ]);
    await expect(count(before)).resolves.toBeNull();

    config.set("testReports.billingStartDate", "");
    await expect(count(after)).resolves.toBeNull();
    await expect(getUsage()).resolves.toEqual([]);
  });

  test("a run analyzed again keeps its verdict and is counted once", async ({
    project,
  }) => {
    await createEarlierRuns(project, repeat(0.5, 10));
    const billable = await createBalancedRun(project, 0.5);
    await expect(count(billable)).resolves.toBe("billable");

    // Savings refined since.
    await TestRun.query().patch(getGainValues(0));
    await expect(count(billable)).resolves.toBe("billable");
    const free = await createBalancedRun(project, 0, {
      createdAt: addHours(RAN_AT, 1).toISOString(),
    });
    await expect(count(free)).resolves.toBe("low_gain");
    await TestRun.query().patch(getGainValues(0.5));
    await expect(count(free)).resolves.toBe("low_gain");

    await expect(getUsage()).resolves.toEqual([
      {
        testRunId: billable.id,
        suite: billable.name,
        ranAt: RAN_AT,
        // Two shards of 5 seconds.
        testDurationMs: "10000",
      },
    ]);
  });

  test("a run two shards complete at once is counted once", async ({
    project,
  }) => {
    await createEarlierRuns(project, repeat(0.5, 10));
    const testRun = await createBalancedRun(project, 0.5);

    await expect(
      Promise.all(Array.from({ length: 5 }, () => count(testRun))),
    ).resolves.toEqual(Array.from({ length: 5 }, () => "billable"));
    await expect(getUsage()).resolves.toHaveLength(1);
  });
});

describe("getBillableTestMinutes", () => {
  test("totals the runs an account started in a period", async ({
    project,
  }) => {
    const from = new Date("2027-02-10T15:30:00.000Z");
    const to = new Date("2027-03-10T15:30:00.000Z");
    const [deletedProject, otherProject] = await Promise.all([
      factory.Project.create({
        accountId: project.accountId,
        deletedAt: to.toISOString(),
      }),
      factory.Project.create(),
    ]);
    const beforeEnd = new Date(to.getTime() - 1);
    const beforeStart = new Date(from.getTime() - 1);
    await knex("billable_test_run_usage").insert(
      [
        { projectId: project.id, ranAt: from, testDurationMs: 100_000 },
        { projectId: project.id, ranAt: beforeEnd, testDurationMs: 110_000 },
        { projectId: deletedProject.id, ranAt: from, testDurationMs: 200_000 },
        { projectId: project.id, ranAt: beforeStart, testDurationMs: 600_000 },
        { projectId: project.id, ranAt: to, testDurationMs: 600_000 },
        { projectId: otherProject.id, ranAt: from, testDurationMs: 600_000 },
      ].map((usage, index) => ({
        ...usage,
        testRunId: String(index + 1),
        suite: "e2e",
      })),
    );

    const { accountId } = project;
    // 410 seconds: a started minute is left out of the total, not of each run.
    await expect(getBillableTestMinutes({ accountId, from, to })).resolves.toBe(
      6,
    );
    await expect(
      getBillableTestMinutes({ accountId, from: BILLING_START, to: RAN_AT }),
    ).resolves.toBe(0);
  });

  test("keeps the runs retention deleted", async ({ project }) => {
    await createEarlierRuns(project, repeat(0.5, 10));
    const testRun = await createBalancedRun(project, 0.5, {
      durationMs: 60_000,
      balancingSavingMs: 60_000,
    });
    await count(testRun);

    await deleteTestRunRows([testRun.id]);

    await expect(
      getBillableTestMinutes({
        accountId: project.accountId,
        from: BILLING_START,
        to: addHours(RAN_AT, 1),
      }),
    ).resolves.toBe(2);
  });
});
