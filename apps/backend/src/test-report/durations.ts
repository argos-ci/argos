import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { TestRun, type TestCaseKind } from "@/database/models";
import { redisCache } from "@/util/redis";

import { getStatsDay } from "./partition";

/** The days of history a plan reads, the last one the day before it. */
const PLANNING_DAYS = 14;

/**
 * The mean duration of the executions that passed on their first attempt, by
 * test case key, over the full days before `day`. Test cases belong to the
 * project, not to a suite: a suite gets the others' too, and looks up its own.
 */
async function readTestDurations(input: {
  projectId: string;
  day: string;
  kind: TestCaseKind;
}): Promise<Record<string, number>> {
  const from = getStatsDay(
    new Date(Date.parse(input.day) - PLANNING_DAYS * 86_400_000),
  );
  const rows = await knex("test_cases")
    .join(
      "test_case_daily_stats",
      "test_case_daily_stats.testCaseId",
      "test_cases.id",
    )
    .where("test_cases.projectId", input.projectId)
    .where("test_cases.kind", input.kind)
    .where("test_case_daily_stats.date", ">=", from)
    .where("test_case_daily_stats.date", "<", input.day)
    .groupBy("test_cases.id")
    .havingRaw(`sum("durationCount") > 0`)
    .select<{ key: string; durationMs: number }[]>(
      "test_cases.key",
      knex.raw(
        `round(sum("durationSumMs") / sum("durationCount"))::integer AS "durationMs"`,
      ),
    );
  return Object.fromEntries(rows.map((row) => [row.key, row.durationMs]));
}

// Every shard of a run asks at once, and the runs of a project created on the
// same day read the same days.
const durationsStore = redisCache.createStore({
  fetch: async (projectId: string, day: string, kind: TestCaseKind) =>
    JSON.stringify(await readTestDurations({ projectId, day, kind })),
  getCacheKey: (projectId, day, kind) => [
    "test-durations",
    projectId,
    day,
    kind,
  ],
  maxAge: 3_600_000,
  timeout: 20_000,
  serialize: (json) => json,
  deserialize: (json) => json,
});

/**
 * The day the first run of a run's suite on its commit was created. A job run
 * again makes a run of its own when its nonce changes, as each attempt of a
 * GitHub Actions run does, maybe on a later day: it then reads the same days
 * as the first, so each shard runs again the tests it ran.
 */
async function getPlanningDay(
  testRun: Pick<TestRun, "projectId" | "name" | "commit">,
): Promise<string> {
  const first = await TestRun.query()
    .select("createdAt")
    .where({
      projectId: testRun.projectId,
      name: testRun.name,
      commit: testRun.commit,
    })
    .orderBy("createdAt")
    .first();
  invariant(first, "A test run was not found among its commit's");
  return getStatsDay(new Date(first.createdAt));
}

/**
 * The expected duration in milliseconds of each test or file of a run's
 * project, as a JSON object keyed like test cases (`getTestCaseKey`). Read
 * from the days before the first run of its suite on its commit was created:
 * its shards ask at different times, as do the jobs run again, and those days
 * no longer change, so each one gets the same durations. Left as JSON: it
 * holds a key per test, megabytes for a large suite, and every shard reads it.
 */
export async function getTestRunDurationsJson(input: {
  testRun: Pick<TestRun, "projectId" | "name" | "commit">;
  kind: TestCaseKind;
}): Promise<string> {
  const { testRun, kind } = input;
  return durationsStore.get(
    testRun.projectId,
    await getPlanningDay(testRun),
    kind,
  );
}
